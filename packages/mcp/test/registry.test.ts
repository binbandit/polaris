import { test, expect } from 'bun:test';
import { resolve } from 'node:path';
import { createMcpRegistry } from '../src/registry.ts';
import type { ServerStatus, SpuriousOutput } from '../src/types.ts';

const FIXTURE = resolve(import.meta.dir, 'fixtures/echo-server.ts');

test('M1 — add() stores a config and surfaces it via status()', () => {
  const reg = createMcpRegistry({ polarisVersion: '0.0.0' });
  reg.add('fixture', { type: 'stdio', command: 'bun', args: ['run', FIXTURE] });
  expect(reg.status('fixture').state).toBe('idle');
});

test('M2 — connectAll resolves with a result per server', async () => {
  const reg = createMcpRegistry({ polarisVersion: '0.0.0' });
  reg.add('fixture', { type: 'stdio', command: 'bun', args: ['run', FIXTURE] });
  const results = await reg.connectAll();
  expect(results.length).toBe(1);
  expect(results[0]?.id).toBe('fixture');
  expect(results[0]?.ok).toBe(true);
  expect(results[0]?.toolCount).toBeGreaterThanOrEqual(1);
  await reg.close();
});

test('M3 — connection failure puts status into broken with the failure reason', async () => {
  const statuses: Array<{ id: string; status: ServerStatus }> = [];
  const reg = createMcpRegistry({
    polarisVersion: '0.0.0',
    onStatusChange: (id, status) => statuses.push({ id, status }),
  });
  reg.add('bad', { type: 'stdio', command: '/nonexistent/binary' });
  const results = await reg.connectAll();
  expect(results[0]?.ok).toBe(false);
  expect(reg.status('bad').state).toMatch(/broken|paused/);
  // We saw a connecting → broken (or paused, if threshold=1) transition.
  expect(statuses.some((s) => s.status.state === 'connecting')).toBe(true);
  await reg.close();
});

test('M4 — repeat failures trip the circuit breaker into paused', async () => {
  const reg = createMcpRegistry({
    polarisVersion: '0.0.0',
    breakerThreshold: 2,
    breakerWindowMs: 60_000,
    breakerCooldownMs: 30_000,
  });
  reg.add('flaky', { type: 'stdio', command: '/nonexistent/binary' });
  // Burn through threshold attempts.
  await reg.connectAll();
  await reg.connectAll();
  const final = reg.status('flaky');
  expect(final.state).toBe('paused');
  if (final.state === 'paused') {
    expect(final.reason).toContain('failures');
  }
  await reg.close();
});

test('M5 — paused server is short-circuited on subsequent connects', async () => {
  const reg = createMcpRegistry({
    polarisVersion: '0.0.0',
    breakerThreshold: 1,
    breakerWindowMs: 60_000,
    breakerCooldownMs: 30_000,
  });
  reg.add('skip', { type: 'stdio', command: '/nonexistent/binary' });
  await reg.connectAll();
  expect(reg.status('skip').state).toBe('paused');
  const second = await reg.connectAll();
  expect(second[0]?.error).toContain('breaker');
  await reg.close();
});

test('M6 — onSpurious receives non-JSON-RPC bytes from connected servers', async () => {
  const spurious: SpuriousOutput[] = [];
  const reg = createMcpRegistry({
    polarisVersion: '0.0.0',
    onSpurious: (e) => spurious.push(e),
  });
  reg.add('fixture', { type: 'stdio', command: 'bun', args: ['run', FIXTURE] });
  await reg.connectAll();
  // The fixture intentionally prints a banner and stderr line at startup.
  expect(spurious.length).toBeGreaterThan(0);
  expect(spurious.some((s) => s.bytes.includes('hello banner'))).toBe(true);
  await reg.close();
});

test('M7 — tools() aggregates registered tools from connected servers', async () => {
  const reg = createMcpRegistry({ polarisVersion: '0.0.0' });
  reg.add('fixture', { type: 'stdio', command: 'bun', args: ['run', FIXTURE] });
  await reg.connectAll();
  const tools = reg.tools();
  // Echo fixture exposes one tool, namespaced as fixture.echo.
  expect(tools.length).toBe(1);
  expect(tools[0]?.name).toBe('fixture.echo');
  await reg.close();
});

test('M8 — close shuts everything down without throwing', async () => {
  const reg = createMcpRegistry({ polarisVersion: '0.0.0' });
  reg.add('fixture', { type: 'stdio', command: 'bun', args: ['run', FIXTURE] });
  await reg.connectAll();
  await reg.close();
  // After close, statuses should still be readable (no-throw).
  expect(reg.statuses().size).toBe(0);
});
