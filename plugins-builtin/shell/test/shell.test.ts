import { test, expect } from 'bun:test';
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
  ToolCallId,
  TurnId,
} from '@polaris/core';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import shellPlugin from '../src/index.ts';

async function setup() {
  const cwd = mkdtempSync(`${tmpdir()}/polaris-shell-test-`);
  const bus = createEventBus<EngineEventMap>();
  const tools = createToolRegistry();
  const hooks = createHookRegistry(bus);
  const providers = createProviderRegistry();
  const matcher = createMatcher({
    default: 'allow', // tests opt-in to allow so the matcher doesn't gate
    rules: [],
  });
  const host = createPluginHost({
    polarisVersion: '0.0.0',
    project: { root: cwd, polarisDir: resolve(cwd, '.polaris'), cwd },
    toolRegistry: tools,
    hookRegistry: hooks,
    providers,
    bus,
    pluginId: 'polaris.shell',
    grantedEnv: new Set(),
  });
  await shellPlugin.setup({ host, settings: undefined as never, log: host.log });

  const elicit: ElicitFn = async () => ({ action: 'accept' });
  const runtime = createToolRuntime({ bus, hooks, matcher, validate: validateJsonSchema });
  const tool = tools.get('bash.run');
  if (!tool) throw new Error('bash.run not registered');

  return {
    cwd,
    bus,
    invoke(input: unknown) {
      return runtime.invoke({
        tool,
        toolCallId: ToolCallId('tc'),
        turnId: TurnId('t'),
        input,
        cwd,
        signal: AbortSignal.timeout(20_000),
        elicit,
      });
    },
  };
}

test('bash.run — captures stdout and exit code', async () => {
  const { invoke } = await setup();
  const result = await invoke({ command: 'echo hello' });
  expect(result.status).toBe('ok');
  if (result.status === 'ok') {
    const out = result.output as { stdout: string; exitCode: number };
    expect(out.stdout.trim()).toBe('hello');
    expect(out.exitCode).toBe(0);
  }
});

test('bash.run — non-zero exit propagates', async () => {
  const { invoke } = await setup();
  const result = await invoke({ command: 'false' });
  expect(result.status).toBe('ok');
  if (result.status === 'ok') {
    const out = result.output as { exitCode: number };
    expect(out.exitCode).not.toBe(0);
  }
});

test('bash.run — timeout kills long-running commands', async () => {
  const { invoke } = await setup();
  const result = await invoke({ command: 'sleep 5', timeoutMs: 1000 });
  expect(result.status).toBe('ok');
  if (result.status === 'ok') {
    const out = result.output as { exitCode: number; timedOut: boolean };
    // Killed by SIGTERM → non-zero exit and timedOut=true.
    expect(out.exitCode).not.toBe(0);
    expect(out.timedOut).toBe(true);
  }
});

test('bash.run — rejects absolute cwd', async () => {
  const { invoke } = await setup();
  const result = await invoke({ command: 'echo x', cwd: '/etc' });
  expect(result.status).toBe('error');
  if (result.status === 'error') {
    expect(result.error.message).toMatch(/absolute|escapes/i);
  }
});

test('bash.run — rejects interactive commands', async () => {
  const { invoke } = await setup();
  const result = await invoke({ command: 'less foo.txt' });
  expect(result.status).toBe('error');
  if (result.status === 'error') {
    expect(result.error.message).toMatch(/interactive/i);
  }
});

test('bash.run — captures stderr separately', async () => {
  const { invoke } = await setup();
  const result = await invoke({ command: 'echo OK; echo BAD 1>&2' });
  expect(result.status).toBe('ok');
  if (result.status === 'ok') {
    const out = result.output as { stdout: string; stderr: string };
    expect(out.stdout).toContain('OK');
    expect(out.stderr).toContain('BAD');
  }
});
