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
  type ToolDef,
  type ToolInvocationOutcome,
  ToolCallId,
  TurnId,
} from '@polaris/core';
import type { PluginDefinition } from '@polaris/plugin-api';

export interface Harness {
  cwd: string;
  invoke(name: string, input: unknown): Promise<ToolInvocationOutcome>;
  cleanup(): void;
}

export async function makeHarness(plugin: PluginDefinition): Promise<Harness> {
  const cwd = mkdtempSync(`${tmpdir()}/polaris-fs-test-`);
  const bus = createEventBus<EngineEventMap>();
  const tools = createToolRegistry();
  const hooks = createHookRegistry(bus);
  const providers = createProviderRegistry();
  const matcher = createMatcher({ default: 'allow', rules: [] });
  const host = createPluginHost({
    polarisVersion: '0.0.0',
    project: { root: cwd, polarisDir: resolve(cwd, '.polaris'), cwd },
    toolRegistry: tools,
    hookRegistry: hooks,
    providers,
    bus,
    pluginId: plugin.name,
    grantedEnv: new Set(),
  });
  await plugin.setup({ host, settings: undefined as never, log: host.log });

  const elicit: ElicitFn = async () => ({ action: 'accept' });
  const runtime = createToolRuntime({ bus, hooks, matcher, validate: validateJsonSchema });

  return {
    cwd,
    async invoke(name, input) {
      const tool = tools.get(name) as ToolDef | undefined;
      if (!tool) throw new Error(`tool '${name}' not registered`);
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
    cleanup() {
      rmSync(cwd, { recursive: true, force: true });
    },
  };
}
