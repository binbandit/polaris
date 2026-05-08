import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createAgentLoop, type AgentLoop } from './agent/loop.ts';
import { createEventBus, type EventBus } from './events/bus.ts';
import type { EngineEventMap } from './events/engine-events.ts';
import { PolarisError } from './errors.ts';
import { createMatcher, type Matcher } from './permissions/matcher.ts';
import { DEFAULT_POLICY } from './permissions/policy.ts';
import type { PermissionPolicy } from './types/permissions.ts';
import { createHookRegistry, type HookRegistry } from './runtime/hook-registry.ts';
import {
  createPluginHost,
  createProviderRegistry,
  type ProviderRegistry,
} from './runtime/plugin-host.ts';
import { createToolRegistry, type ToolRegistry } from './runtime/tool-registry.ts';
import { createToolRuntime, type ToolRuntime } from './runtime/tool-runtime.ts';
import { validateJsonSchema } from './runtime/validate.ts';
import { createSessionStore, type SessionStore } from './session/store.ts';
import { createSkillRegistry, type SkillRegistry } from './skills/registry.ts';
import type { Provider } from './types/provider.ts';

/**
 * The Engine — the wiring of every Module the runtime needs.
 *
 * Was previously inlined into the SDK's `createAgent` factory; the future
 * `polaris serve` daemon would have re-implemented the same graph.
 * Hoisted into one Module so both the SDK Adapter and the server Adapter
 * sit on top of the same Engine.
 *
 * The Interface is small (`createEngine(opts) → Engine`); the
 * Implementation is the orchestration.
 */
export interface Engine extends AsyncDisposable {
  readonly bus: EventBus<EngineEventMap>;
  readonly tools: ToolRegistry;
  readonly hooks: HookRegistry;
  readonly providers: ProviderRegistry;
  readonly matcher: Matcher;
  readonly toolRuntime: ToolRuntime;
  readonly loop: AgentLoop;
  readonly sessions: SessionStore;
  readonly skills: SkillRegistry;
  /** Project root the engine is bound to (cwd of plugin hosts, sessions, etc.). */
  readonly cwd: string;
  /** `<cwd>/.polaris` (created on engine boot). */
  readonly polarisDir: string;
}

export interface EngineOptions {
  /** Project root the engine is bound to. Defaults to `process.cwd()`. */
  readonly cwd?: string;
  /** Permission policy. Defaults to DEFAULT_POLICY (sandboxed). */
  readonly policy?: PermissionPolicy;
  /**
   * SQLite path for the session store. Defaults to
   * `<cwd>/.polaris/sessions.sqlite`. Pass `:memory:` for tests.
   */
  readonly storagePath?: string;
}

/**
 * Wire up the Engine. Provider registration and plugin loading are the
 * Adapter's job — the Engine owns no knowledge of either; it just exposes
 * the Modules a caller can populate.
 */
export function createEngine(opts: EngineOptions = {}): Engine {
  const cwd = opts.cwd ?? process.cwd();
  const polarisDir = resolve(cwd, '.polaris');
  try {
    mkdirSync(polarisDir, { recursive: true });
  } catch {
    // best-effort; the SQLite open will fail with a clearer message
  }

  const storagePath = opts.storagePath ?? resolve(polarisDir, 'sessions.sqlite');

  const bus = createEventBus<EngineEventMap>();
  const tools = createToolRegistry();
  const hooks = createHookRegistry(bus);
  const providers = createProviderRegistry();
  const matcher = createMatcher(opts.policy ?? DEFAULT_POLICY);
  const sessions = createSessionStore({ path: storagePath });
  const toolRuntime = createToolRuntime({ bus, hooks, matcher, validate: validateJsonSchema });
  const loop = createAgentLoop({ bus, tools, toolRuntime, hooks });
  const skills = createSkillRegistry();

  return {
    bus,
    tools,
    hooks,
    providers,
    matcher,
    toolRuntime,
    loop,
    sessions,
    skills,
    cwd,
    polarisDir,
    async [Symbol.asyncDispose]() {
      bus.clear();
      await sessions[Symbol.asyncDispose]();
    },
  };
}

/**
 * Convenience: load a plugin's setup() against the Engine, returning the
 * Disposable the plugin returned (or undefined). The Adapter (SDK or
 * server) can choose to track these for hot-reload purposes.
 */
export async function loadPluginInto(
  engine: Engine,
  plugin: {
    readonly name: string;
    readonly version: string;
    readonly capabilities?: readonly string[];
    setup(ctx: {
      host: import('./runtime/plugin-host.ts').PluginHost;
      settings: never;
      log: import('./runtime/plugin-host.ts').PluginLogger;
    }): unknown | Promise<unknown>;
  },
  polarisVersion: string,
): Promise<void> {
  const host = createPluginHost({
    polarisVersion,
    project: { root: engine.cwd, polarisDir: engine.polarisDir, cwd: engine.cwd },
    toolRegistry: engine.tools,
    hookRegistry: engine.hooks,
    providers: engine.providers,
    bus: engine.bus,
    pluginId: plugin.name,
    grantedEnv: collectEnvCaps(plugin.capabilities ?? []),
  });
  try {
    await plugin.setup({ host, settings: undefined as never, log: host.log });
    engine.bus.emit('plugin.loaded', { id: plugin.name, version: plugin.version });
  } catch (e) {
    const err =
      e instanceof PolarisError
        ? e
        : new PolarisError('PLUGIN_SETUP_FAILED', (e as Error).message, { cause: e });
    engine.bus.emit('plugin.error', { id: plugin.name, error: err });
  }
}

function collectEnvCaps(caps: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const c of caps) {
    if (c.startsWith('env:')) out.add(c.slice(4));
  }
  return out;
}
