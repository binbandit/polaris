import { test, expect } from 'bun:test';
import { makeHarness } from '@polaris/plugin-testkit';
import shellPlugin from '../src/index.ts';

async function setup() {
  const harness = await makeHarness(shellPlugin);
  return {
    cwd: harness.cwd,
    bus: harness.bus,
    cleanup: () => harness.cleanup(),
    invoke(input: unknown) {
      return harness.invoke('bash.run', input);
    },
  };
}

test('bash.run — captures stdout and exit code', async () => {
  const { invoke, cleanup } = await setup();
  try {
    const result = await invoke({ command: 'echo hello' });
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      const out = result.output as { stdout: string; exitCode: number };
      expect(out.stdout.trim()).toBe('hello');
      expect(out.exitCode).toBe(0);
    }
  } finally {
    cleanup();
  }
});

test('bash.run — non-zero exit propagates', async () => {
  const { invoke, cleanup } = await setup();
  try {
    const result = await invoke({ command: 'false' });
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      const out = result.output as { exitCode: number };
      expect(out.exitCode).not.toBe(0);
    }
  } finally {
    cleanup();
  }
});

test('bash.run — timeout kills long-running commands', async () => {
  const { invoke, cleanup } = await setup();
  try {
    const result = await invoke({ command: 'sleep 5', timeoutMs: 1000 });
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      const out = result.output as { exitCode: number; timedOut: boolean };
      expect(out.exitCode).not.toBe(0);
      expect(out.timedOut).toBe(true);
    }
  } finally {
    cleanup();
  }
});

test('bash.run — rejects absolute cwd', async () => {
  const { invoke, cleanup } = await setup();
  try {
    const result = await invoke({ command: 'echo x', cwd: '/etc' });
    expect(result.status).toBe('error');
    if (result.status === 'error') {
      expect(result.error.message).toMatch(/absolute|escapes/i);
    }
  } finally {
    cleanup();
  }
});

test('bash.run — rejects interactive commands', async () => {
  const { invoke, cleanup } = await setup();
  try {
    const result = await invoke({ command: 'less foo.txt' });
    expect(result.status).toBe('error');
    if (result.status === 'error') {
      expect(result.error.message).toMatch(/interactive/i);
    }
  } finally {
    cleanup();
  }
});

test('bash.run — captures stderr separately', async () => {
  const { invoke, cleanup } = await setup();
  try {
    const result = await invoke({ command: 'echo OK; echo BAD 1>&2' });
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      const out = result.output as { stdout: string; stderr: string };
      expect(out.stdout).toContain('OK');
      expect(out.stderr).toContain('BAD');
    }
  } finally {
    cleanup();
  }
});
