import type { EventBus } from '../events/bus.ts';
import type { EngineEventMap } from '../events/engine-events.ts';
import type { HookEvent, HookHandler } from '../types/hooks.ts';
import type { Provider } from '../types/provider.ts';
import type { ToolDef } from '../types/tool.ts';
import type { HookRegistry } from './hook-registry.ts';
import type { ToolRegistry } from './tool-registry.ts';

/**
 * The contract a plugin sees in its `setup({ host })` call. Stays small on
 * purpose — plugins should request capabilities via the manifest, not poke
 * at host internals.
 */
export interface PluginHost {
  readonly polarisVersion: string;
  readonly project: ProjectInfo;
  readonly tools: PluginToolApi;
  readonly hooks: PluginHookApi;
  readonly providers: PluginProviderApi;
  readonly log: PluginLogger;
  readonly bus: EventBus<EngineEventMap>;
  /** Read-only access to plugin's own settings, scoped to its name. */
  readonly settings: <T = unknown>() => T | undefined;
  /** Get an env var (returns undefined if not allowed by capability gate). */
  readonly env: (name: string) => string | undefined;
}

export interface ProjectInfo {
  readonly root: string;
  readonly polarisDir: string;
  readonly cwd: string;
}

export interface PluginToolApi {
  register(tool: ToolDef): Disposable;
  unregister(name: string): void;
  has(name: string): boolean;
}

export interface PluginHookApi {
  register<E extends HookEvent>(handler: Omit<HookHandler<E>, 'source'>): Disposable;
}

export interface PluginProviderApi {
  /** Plugins can register additional providers (e.g. a private LLM gateway). */
  register(provider: Provider): Disposable;
}

export interface PluginLogger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

export interface CreateHostOptions {
  readonly polarisVersion: string;
  readonly project: ProjectInfo;
  readonly toolRegistry: ToolRegistry;
  readonly hookRegistry: HookRegistry;
  readonly providers: ProviderRegistry;
  readonly bus: EventBus<EngineEventMap>;
  readonly pluginId: string;
  readonly grantedEnv: ReadonlySet<string>;
  readonly settings?: () => unknown;
}

/** A minimal provider registry the host wraps. */
export interface ProviderRegistry {
  register(provider: Provider, owner: string): Disposable;
  unregister(id: string): void;
  unregisterByOwner(owner: string): number;
  get(id: string): Provider | undefined;
  list(): readonly Provider[];
}

export function createPluginHost(opts: CreateHostOptions): PluginHost {
  const log = makeLogger(opts.pluginId);
  return {
    polarisVersion: opts.polarisVersion,
    project: opts.project,
    bus: opts.bus,
    log,
    tools: {
      register(tool) {
        return opts.toolRegistry.register(tool, opts.pluginId);
      },
      unregister(name) {
        opts.toolRegistry.unregister(name);
      },
      has(name) {
        return opts.toolRegistry.get(name) !== undefined;
      },
    },
    hooks: {
      register(handler) {
        return opts.hookRegistry.register({ ...handler, source: opts.pluginId } as HookHandler);
      },
    },
    providers: {
      register(provider) {
        return opts.providers.register(provider, opts.pluginId);
      },
    },
    settings: <T>() => (opts.settings ? (opts.settings() as T) : undefined),
    env(name) {
      if (!opts.grantedEnv.has(name)) {
        log.warn(`requested env '${name}' not in capability grants`, {
          plugin: opts.pluginId,
        });
        return undefined;
      }
      return process.env[name];
    },
  };
}

function makeLogger(pluginId: string): PluginLogger {
  const prefix = `[polaris/plugin ${pluginId}]`;
  return {
    debug: (msg, fields) => console.debug(prefix, msg, fields ?? ''),
    info: (msg, fields) => console.info(prefix, msg, fields ?? ''),
    warn: (msg, fields) => console.warn(prefix, msg, fields ?? ''),
    error: (msg, fields) => console.error(prefix, msg, fields ?? ''),
  };
}

/** Default ProviderRegistry implementation. */
export function createProviderRegistry(): ProviderRegistry {
  const providers = new Map<string, { provider: Provider; owner: string }>();
  return {
    register(provider, owner) {
      providers.set(provider.id, { provider, owner });
      return {
        [Symbol.dispose]: () => {
          providers.delete(provider.id);
        },
      };
    },
    unregister(id) {
      providers.delete(id);
    },
    unregisterByOwner(owner) {
      let n = 0;
      for (const [id, e] of providers.entries()) {
        if (e.owner === owner) {
          providers.delete(id);
          n++;
        }
      }
      return n;
    },
    get(id) {
      return providers.get(id)?.provider;
    },
    list() {
      return [...providers.values()].map((e) => e.provider);
    },
  };
}
