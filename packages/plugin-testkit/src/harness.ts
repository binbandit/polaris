import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  createEventBus,
  createHookRegistry,
  createMatcher,
  createPluginHost,
  createProviderRegistry,
  createToolRegistry,
  createToolRuntime,
  validateJsonSchema,
  type ElicitFn,
  type EngineEventMap,
  type EventBus,
  type PermissionPolicy,
  type PluginHost,
  type ToolDef,
  type ToolInvocationOutcome,
  ToolCallId,
  TurnId,
} from '@polaris/core';
import type { PluginDefinition } from '@polaris/plugin-api';

export interface HarnessOptions {
  /**
   * Permission policy applied to tool invocations. Defaults to
   * `{ default: 'allow', rules: [] }` so test setup doesn't have to
   * navigate the sandboxed-by-default policy. Override to test policy
   * interactions explicitly.
   */
  readonly policy?: PermissionPolicy;
  /**
   * Elicit transport. Defaults to auto-accepting every prompt — the most
   * useful default for happy-path tests. Override with a programmable mock
   * to test approval flows.
   */
  readonly elicit?: ElicitFn;
  /**
   * Pre-populate the temp project root with these files (paths relative
   * to cwd, contents as strings). Saves boilerplate `Bun.write` calls.
   */
  readonly files?: Readonly<Record<string, string>>;
}

export interface Harness extends AsyncDisposable {
  /** The temp project root the host is bound to. */
  readonly cwd: string;
  /** The PluginHost handed to the plugin's setup(). */
  readonly host: PluginHost;
  /** The engine event bus — subscribe for assertions. */
  readonly bus: EventBus<EngineEventMap>;
  /** Invoke a registered tool by name through the runtime. */
  invoke(name: string, input: unknown): Promise<ToolInvocationOutcome>;
  /** Look up a registered ToolDef without invoking. */
  getTool(name: string): ToolDef | undefined;
  /** Remove the temp project tree. Auto-runs on `await using` disposal. */
  cleanup(): void;
}

/**
 * Build a Harness, set up the plugin, and return everything ready for
 * tests. The plugin's `setup()` runs synchronously before this returns,
 * so any tools/hooks/providers it registers are available immediately.
 */
export async function makeHarness(
  plugin: PluginDefinition,
  opts: HarnessOptions = {},
): Promise<Harness> {
  const cwd = mkdtempSync(`${tmpdir()}/polaris-test-`);

  // Seed files if requested.
  if (opts.files) {
    for (const [path, content] of Object.entries(opts.files)) {
      await Bun.write(resolve(cwd, path), content);
    }
  }

  const bus = createEventBus<EngineEventMap>();
  const tools = createToolRegistry();
  const hooks = createHookRegistry(bus);
  const providers = createProviderRegistry();
  const matcher = createMatcher(opts.policy ?? { default: 'allow', rules: [] });
  const host = createPluginHost({
    polarisVersion: '0.0.0',
    project: { root: cwd, polarisDir: resolve(cwd, '.polaris'), cwd },
    toolRegistry: tools,
    hookRegistry: hooks,
    providers,
    bus,
    pluginId: plugin.name,
    grantedEnv: collectEnvCaps(plugin.capabilities ?? []),
  });

  await plugin.setup({ host, settings: undefined as never, log: host.log });

  const elicit: ElicitFn = opts.elicit ?? (async () => ({ action: 'accept' }));
  const runtime = createToolRuntime({ bus, hooks, matcher, validate: validateJsonSchema });

  const harness: Harness = {
    cwd,
    host,
    bus,
    async invoke(name, input) {
      const tool = tools.get(name);
      if (!tool) throw new Error(`tool '${name}' is not registered`);
      return runtime.invoke({
        tool,
        toolCallId: ToolCallId('tc'),
        turnId: TurnId('t'),
        input,
        cwd,
        signal: AbortSignal.timeout(10_000),
        elicit,
      });
    },
    getTool(name) {
      return tools.get(name);
    },
    cleanup() {
      rmSync(cwd, { recursive: true, force: true });
    },
    async [Symbol.asyncDispose]() {
      this.cleanup();
    },
  };
  return harness;
}

function collectEnvCaps(caps: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const c of caps) {
    if (c.startsWith('env:')) out.add(c.slice(4));
  }
  return out;
}
