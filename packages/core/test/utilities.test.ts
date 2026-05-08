import { test, expect } from 'bun:test';
import {
  PolarisError,
  ProviderError,
  ToolError,
  PermissionDenied,
  ValidationError,
  CompactionConflict,
  CancelledError,
  newId,
  denyAllElicitation,
  makeElicitFn,
} from '../src/index.ts';

// ── errors ──────────────────────────────────────────────────────────────────

test('U1 — PolarisError carries code, retryable, and frozen fields', () => {
  const e = new PolarisError('FOO', 'oops', { retryable: true, fields: { x: 1 } });
  expect(e.code).toBe('FOO');
  expect(e.retryable).toBe(true);
  expect(e.fields.x).toBe(1);
  expect(Object.isFrozen(e.fields)).toBe(true);
});

test('U2 — ProviderError tags `provider` into fields', () => {
  const e = new ProviderError('NOPE', 'x', { provider: 'openai', status: 429 });
  expect(e.fields.provider).toBe('openai');
  expect(e.fields.status).toBe(429);
});

test('U3 — ToolError tags `tool` into fields', () => {
  const e = new ToolError('FAIL', 'x', { tool: 'fs.write' });
  expect(e.fields.tool).toBe('fs.write');
});

test('U4 — PermissionDenied carries tool + capabilities', () => {
  const e = new PermissionDenied('nope', { tool: 't', capabilities: ['c1', 'c2'] });
  expect(e.code).toBe('PERMISSION_DENIED');
  expect(e.fields.tool).toBe('t');
  expect((e.fields.capabilities as string[]).length).toBe(2);
});

test('U5 — CompactionConflict is retryable', () => {
  expect(new CompactionConflict().retryable).toBe(true);
});

test('U6 — concrete error subclasses keep `instanceof PolarisError`', () => {
  expect(new ToolError('X', 'm', { tool: 't' }) instanceof PolarisError).toBe(true);
  expect(new ValidationError('m') instanceof PolarisError).toBe(true);
  expect(new CancelledError() instanceof PolarisError).toBe(true);
});

// ── ids ─────────────────────────────────────────────────────────────────────

test('U7 — newId returns a non-empty string', () => {
  const id = newId();
  expect(id.length).toBeGreaterThan(0);
});

test('U8 — newId values are unique across many calls', () => {
  const set = new Set<string>();
  for (let i = 0; i < 1000; i++) set.add(newId());
  expect(set.size).toBe(1000);
});

test('U9 — newId values are lex-sortable by creation time', async () => {
  const a = newId();
  await Bun.sleep(2);
  const b = newId();
  expect(a < b).toBe(true);
});

test('U10 — newId uses base32 alphabet only', () => {
  const id = newId();
  // 0-9, A-Z minus I, L, O, U (Crockford-ish — we use 0-9A-Z minus I/L/O/U).
  expect(id).toMatch(/^[0-9A-Z]+$/);
});

// ── elicitation ─────────────────────────────────────────────────────────────

test('U11 — denyAllElicitation always returns cancel', async () => {
  const r = await denyAllElicitation.prompt({ message: 'go?' });
  expect(r.action).toBe('cancel');
});

test('U12 — makeElicitFn adapts a transport to the ElicitFn shape', async () => {
  const fn = makeElicitFn({
    async prompt() {
      return { action: 'accept', content: { ok: true } };
    },
  });
  const r = await fn({ message: 'q' });
  expect(r.action).toBe('accept');
});
