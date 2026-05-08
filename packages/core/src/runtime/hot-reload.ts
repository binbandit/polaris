import type { Engine } from '@/engine.ts';
import { PolarisError } from '@/errors.ts';
import { createPluginHost } from './plugin-host.ts';

/**
 * Hot reload Module — load plugin source files at runtime, swap them
 * live when they change. Sits on top of the OwnerRegistry infrastructure
 * we built earlier: every tool/hook/provider/skill registered by a
 * plugin is keyed by an owner string. Reloading is "yank everything
 * keyed by `<file path>`, then run the new plugin's setup."
 *
 * The cache-bust dynamic import means each reload sees fresh source —
 * Bun's TypeScript-native execution makes this cheap; no transpile,
 * no build step.
 *
 * Errors during reload don't kill the running plugin: we run the new
 * setup before yanking the old, so a broken edit leaves the previous
 * version active until the user fixes it.
 */
export interface PluginHandle extends AsyncDisposable {
  readonly path: string;
  /** The owner key under which this plugin's contributions are tracked. */
  readonly ownerKey: string;
  /** Dispose the plugin's resources and yank everything it registered. */
  readonly unload: () => Promise<void>;
  /** Re-import the file and atomically swap registrations. */
  readonly reload: () => Promise<ReloadResult>;
}

export type ReloadResult =
  | { readonly status: 'ok'; readonly previousVersion?: string; readonly nextVersion?: string }
  | { readonly status: 'error'; readonly error: Error };

interface InternalState {
  asyncDispose?: () => Promise<void>;
  pluginVersion?: string;
}

/**
 * Load a plugin from a `.ts` file. The owner key is the absolute file
 * path so reloads can yank everything that file contributed.
 */
export async function loadPluginFromFile(
  engine: Engine,
  path: string,
  polarisVersion: string,
): Promise<PluginHandle> {
  const ownerKey = `file:${path}`;
  const state: InternalState = {};

  await runSetup(engine, path, polarisVersion, ownerKey, state);

  const handle: PluginHandle = {
    path,
    ownerKey,
    async unload() {
      await disposePlugin(engine, ownerKey, state);
    },
    async reload() {
      // New plugin runs first; on success we yank the old. On failure the
      // old stays active and we surface the error.
      const probeKey = `${ownerKey}:probe`;
      const probeState: InternalState = {};
      try {
        await runSetup(engine, path, polarisVersion, probeKey, probeState);
      } catch (e) {
        return { status: 'error', error: e as Error };
      }
      // Probe loaded clean — promote it. Yank old, then re-key probe's
      // contributions under the canonical owner so subsequent reloads
      // continue to find them. We achieve that by yanking probe AND
      // running setup again under ownerKey — same source, fresh imports.
      await disposePlugin(engine, probeKey, probeState);
      await disposePlugin(engine, ownerKey, state);
      try {
        await runSetup(engine, path, polarisVersion, ownerKey, state);
        return {
          status: 'ok',
          previousVersion: probeState.pluginVersion,
          nextVersion: state.pluginVersion,
        };
      } catch (e) {
        return { status: 'error', error: e as Error };
      }
    },
    async [Symbol.asyncDispose]() {
      await this.unload();
    },
  };
  return handle;
}

async function runSetup(
  engine: Engine,
  path: string,
  polarisVersion: string,
  ownerKey: string,
  state: InternalState,
): Promise<void> {
  // Cache-bust the dynamic import. Bun's module loader honors query params
  // as a distinct module id, so each `?v=<n>` re-evaluates source.
  const url = `${path}?v=${Date.now()}-${Math.random()}`;
  const mod = (await import(url)) as { default?: unknown };
  const def = mod.default as
    | {
        readonly name: string;
        readonly version: string;
        readonly capabilities?: readonly string[];
        setup(ctx: {
          host: import('./plugin-host.ts').PluginHost;
          settings: never;
          log: import('./plugin-host.ts').PluginLogger;
        }): unknown | Promise<unknown>;
      }
    | undefined;

  if (!def || typeof def !== 'object' || typeof def.name !== 'string') {
    throw new PolarisError(
      'PLUGIN_BAD_DEFAULT_EXPORT',
      `Plugin at ${path} did not export a valid definePlugin() default`,
    );
  }

  const host = createPluginHost({
    polarisVersion,
    project: { root: engine.cwd, polarisDir: engine.polarisDir, cwd: engine.cwd },
    toolRegistry: engine.tools,
    hookRegistry: engine.hooks,
    providers: engine.providers,
    bus: engine.bus,
    pluginId: ownerKey,
    grantedEnv: collectEnvCaps(def.capabilities ?? []),
  });

  const result = await def.setup({ host, settings: undefined as never, log: host.log });

  // Stash dispose handler if the plugin returned one.
  if (result && typeof result === 'object' && Symbol.asyncDispose in result) {
    const disposable = result as AsyncDisposable;
    state.asyncDispose = async () => {
      await disposable[Symbol.asyncDispose]();
    };
  }
  state.pluginVersion = def.version;
  engine.bus.emit('plugin.loaded', { id: ownerKey, version: def.version });
}

async function disposePlugin(
  engine: Engine,
  ownerKey: string,
  state: InternalState,
): Promise<void> {
  // 1. Run the plugin's own dispose first so it can release external
  // resources (subprocesses, network connections) cleanly.
  if (state.asyncDispose) {
    try {
      await state.asyncDispose();
    } catch (e) {
      engine.bus.emit('error', e as Error);
    }
  }
  state.asyncDispose = undefined;
  state.pluginVersion = undefined;

  // 2. Yank everything else the plugin contributed via the owner key.
  engine.tools.unregisterByOwner(ownerKey);
  engine.hooks.unregisterByOwner(ownerKey);
  engine.providers.unregisterByOwner(ownerKey);
  engine.skills.unregisterByOwner(ownerKey);

  engine.bus.emit('plugin.unloaded', { id: ownerKey });
}

function collectEnvCaps(caps: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const c of caps) {
    if (c.startsWith('env:')) out.add(c.slice(4));
  }
  return out;
}

/**
 * Watch a plugin file for changes and call `handle.reload()` whenever it
 * changes. Debounces rapid edits to one reload per `debounceMs` (default
 * 200ms) — saving from an editor that does an atomic rename otherwise
 * triggers two reloads in a row.
 */
export interface PluginWatcher extends AsyncDisposable {
  readonly stop: () => void;
}

export interface WatchPluginOptions {
  readonly debounceMs?: number;
  readonly onReload?: (result: ReloadResult) => void;
}

export function watchPluginFile(
  handle: PluginHandle,
  opts: WatchPluginOptions = {},
): PluginWatcher {
  const { watch } = require('node:fs') as typeof import('node:fs');
  const debounceMs = opts.debounceMs ?? 200;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let reloading = false;

  const watcher = watch(handle.path, () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      if (reloading) return;
      reloading = true;
      try {
        const result = await handle.reload();
        opts.onReload?.(result);
      } finally {
        reloading = false;
      }
    }, debounceMs);
  });

  const stop = () => {
    if (timer) clearTimeout(timer);
    watcher.close();
  };

  return {
    stop,
    async [Symbol.asyncDispose]() {
      stop();
    },
  };
}
