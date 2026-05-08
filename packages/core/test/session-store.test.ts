import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  createSessionStore,
  ZERO_USAGE,
  type Usage,
  type SessionStore,
} from '../src/index.ts';

function memStore(): SessionStore {
  return createSessionStore({ path: ':memory:' });
}

test('S1 — createSession returns active session with zero usage', () => {
  const store = memStore();
  const s = store.createSession({ cwd: '/tmp' });
  expect(s.state).toBe('active');
  expect(s.cwd).toBe('/tmp');
  expect(s.cumulativeUsage).toEqual(ZERO_USAGE);
  expect(s.headTurnId).toBeNull();
  expect(typeof s.id).toBe('string');
  expect(s.id.length).toBeGreaterThan(0);
});

test('S2 — getSession returns null for an unknown id', () => {
  const store = memStore();
  // @ts-expect-error — branded type, but we want to feed garbage
  expect(store.getSession('nope')).toBeNull();
});

test('S3 — getSession returns the persisted session', () => {
  const store = memStore();
  const created = store.createSession({ cwd: '/tmp', title: 'first' });
  const fetched = store.getSession(created.id);
  expect(fetched?.id).toBe(created.id);
  expect(fetched?.title).toBe('first');
});

test('S4 — createTurn records parent and provider/model', () => {
  const store = memStore();
  const s = store.createSession({ cwd: '/tmp' });
  const t = store.createTurn({
    sessionId: s.id,
    parent: null,
    request: { role: 'user', content: 'hi' },
    model: 'claude-sonnet-4-6',
    providerId: 'anthropic',
  });
  expect(t.sessionId).toBe(s.id);
  expect(t.parent).toBeNull();
  expect(t.model).toBe('claude-sonnet-4-6');
  expect(t.providerId).toBe('anthropic');
  expect(t.state).toBe('pending');
});

test('S5 — finishTurn flips state and stores usage + messages + tool calls', () => {
  const store = memStore();
  const s = store.createSession({ cwd: '/tmp' });
  const t = store.createTurn({
    sessionId: s.id,
    parent: null,
    request: { role: 'user', content: 'hi' },
    model: 'm',
    providerId: 'p',
  });
  const usage: Usage = { ...ZERO_USAGE, inputTokens: 5, outputTokens: 10, totalTokens: 15 };
  store.finishTurn(t.id, {
    state: 'done',
    stopReason: 'end-turn',
    usage,
    messages: [],
    toolCalls: [],
  });
  const reloaded = store.getTurn(t.id);
  expect(reloaded?.state).toBe('done');
  expect(reloaded?.usage.totalTokens).toBe(15);
});

test('S6 — setHead updates the session head pointer', () => {
  const store = memStore();
  const s = store.createSession({ cwd: '/tmp' });
  const t = store.createTurn({
    sessionId: s.id,
    parent: null,
    request: { role: 'user', content: 'x' },
    model: 'm',
    providerId: 'p',
  });
  store.setHead(s.id, t.id);
  expect(store.getSession(s.id)?.headTurnId).toBe(t.id);
});

test('S7 — appendUsage accumulates across calls', () => {
  const store = memStore();
  const s = store.createSession({ cwd: '/tmp' });
  store.appendUsage(s.id, { ...ZERO_USAGE, inputTokens: 10, totalTokens: 10 });
  store.appendUsage(s.id, { ...ZERO_USAGE, inputTokens: 5, outputTokens: 7, totalTokens: 12 });
  const after = store.getSession(s.id);
  expect(after?.cumulativeUsage.inputTokens).toBe(15);
  expect(after?.cumulativeUsage.outputTokens).toBe(7);
  expect(after?.cumulativeUsage.totalTokens).toBe(22);
});

test('S8 — listTurns returns turns in chronological order', async () => {
  const store = memStore();
  const s = store.createSession({ cwd: '/tmp' });
  const t1 = store.createTurn({
    sessionId: s.id,
    parent: null,
    request: { role: 'user', content: 'a' },
    model: 'm',
    providerId: 'p',
  });
  // Force time to advance so created_at sorts deterministically.
  await Bun.sleep(2);
  const t2 = store.createTurn({
    sessionId: s.id,
    parent: t1.id,
    request: { role: 'user', content: 'b' },
    model: 'm',
    providerId: 'p',
  });
  const turns = store.listTurns(s.id);
  expect(turns.map((t) => t.id)).toEqual([t1.id, t2.id]);
  expect(turns[1]?.parent).toBe(t1.id);
});

test('S9 — appendEvent persists arbitrary payloads (no shape lock)', () => {
  const store = memStore();
  const s = store.createSession({ cwd: '/tmp' });
  // Doesn't throw — append-only event log accepts anything JSON-serializable.
  store.appendEvent(s.id, null, { kind: 'arbitrary', x: 1 });
  store.appendEvent(s.id, null, { kind: 'arbitrary', x: 2 });
  // No public reader yet (M2 brings replay); the contract is just that
  // these don't throw.
  expect(true).toBe(true);
});

test('S10 — sessions persist across store re-open with a real file', async () => {
  const dir = mkdtempSync(`${tmpdir()}/polaris-sess-`);
  const path = resolve(dir, 'sessions.sqlite');
  try {
    const a = createSessionStore({ path });
    const session = a.createSession({ cwd: '/tmp', title: 'across' });
    const turn = a.createTurn({
      sessionId: session.id,
      parent: null,
      request: { role: 'user', content: 'persist' },
      model: 'm',
      providerId: 'p',
    });
    await a[Symbol.asyncDispose]();

    const b = createSessionStore({ path });
    const reloaded = b.getSession(session.id);
    expect(reloaded?.title).toBe('across');
    const turns = b.listTurns(session.id);
    expect(turns.length).toBe(1);
    expect(turns[0]?.id).toBe(turn.id);
    await b[Symbol.asyncDispose]();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S11 — listSessions returns recent first', async () => {
  const store = memStore();
  const a = store.createSession({ cwd: '/tmp', title: 'older' });
  // Force the next session's updated_at to land in a later millisecond so
  // the ordering is deterministic — same-tick inserts tie on updated_at.
  await Bun.sleep(2);
  const b = store.createSession({ cwd: '/tmp', title: 'newer' });
  const list = store.listSessions();
  expect(list[0]?.id).toBe(b.id);
  expect(list[1]?.id).toBe(a.id);
});
