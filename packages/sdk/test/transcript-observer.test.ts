import { test, expect } from 'bun:test';
import {
  createTranscriptObserver,
  createEventBus,
  type EngineEventMap,
  SessionId,
  TurnId,
  ToolCallId,
  ZERO_USAGE,
} from '@/index.ts';

const sid = SessionId('s1');
const tid = TurnId('t1');

test('TO1 — initial snapshot is empty/idle', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  const snap = observer.getSnapshot();

  expect(snap.turns).toEqual([]);
  expect(snap.currentTurnId).toBeNull();
  expect(snap.status).toBe('idle');
  expect(snap.usage.totalTokens).toBe(0);
  expect(snap.costMicroUsd).toBe(0);
  expect(snap.pendingPermission).toBeNull();
  expect(snap.errors).toEqual([]);
});

test('TO2 — turn.start opens a streaming turn', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  const snap = observer.getSnapshot();

  expect(snap.turns.length).toBe(1);
  expect(snap.turns[0]?.id).toBe(tid);
  expect(snap.turns[0]?.status).toBe('streaming');
  expect(snap.turns[0]?.parts).toEqual([]);
  expect(snap.currentTurnId).toBe(tid);
  expect(snap.status).toBe('streaming');
});

test('TO3 — text-delta events accumulate into a single text part on the current turn', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'Hello' } });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: ', ' } });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'world.' } });

  const snap = observer.getSnapshot();
  expect(snap.turns[0]?.parts.length).toBe(1);
  expect(snap.turns[0]?.parts[0]).toEqual({ type: 'text', text: 'Hello, world.' });
});

test('TO4 — interleaved text/thinking/text produces three parts in order', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'pre' } });
  bus.emit('stream.event', { turnId: tid, event: { type: 'thinking-delta', text: 'reason' } });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'post' } });

  const parts = observer.getSnapshot().turns[0]?.parts ?? [];
  expect(parts.length).toBe(3);
  expect(parts[0]).toEqual({ type: 'text', text: 'pre' });
  expect(parts[1]).toEqual({ type: 'thinking', text: 'reason' });
  expect(parts[2]).toEqual({ type: 'text', text: 'post' });
});

test('TO5 — tool-call-start + tool-call-end emit a pending tool part', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  const callId = ToolCallId('tc-1');
  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  bus.emit('stream.event', {
    turnId: tid,
    event: { type: 'tool-call-start', id: callId, name: 'fs.read' },
  });
  bus.emit('stream.event', {
    turnId: tid,
    event: { type: 'tool-call-end', id: callId, input: { path: 'a.ts' } },
  });

  const parts = observer.getSnapshot().turns[0]?.parts ?? [];
  expect(parts.length).toBe(1);
  const p = parts[0];
  expect(p?.type).toBe('tool');
  if (p?.type !== 'tool') throw new Error('unreachable');
  expect(p.toolCallId).toBe(callId);
  expect(p.name).toBe('fs.read');
  expect(p.input).toEqual({ path: 'a.ts' });
  expect(p.status).toBe('pending');
  expect(p.isError).toBe(false);
});

test('TO6 — tool.before flips to running; tool.after flips to done with output', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  const callId = ToolCallId('tc-2');
  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  bus.emit('stream.event', {
    turnId: tid,
    event: { type: 'tool-call-start', id: callId, name: 'fs.read' },
  });
  bus.emit('stream.event', {
    turnId: tid,
    event: { type: 'tool-call-end', id: callId, input: { path: 'a' } },
  });

  bus.emit('tool.before', { turnId: tid, toolCallId: callId, tool: 'fs.read', input: { path: 'a' } });
  let p = observer.getSnapshot().turns[0]?.parts[0];
  if (p?.type !== 'tool') throw new Error('not tool');
  expect(p.status).toBe('running');
  expect(observer.getSnapshot().turns[0]?.status).toBe('tool-running');
  expect(observer.getSnapshot().status).toBe('tool-running');

  bus.emit('tool.after', {
    turnId: tid,
    toolCallId: callId,
    tool: 'fs.read',
    output: 'file contents',
    durationMs: 12,
  });
  p = observer.getSnapshot().turns[0]?.parts[0];
  if (p?.type !== 'tool') throw new Error('not tool');
  expect(p.status).toBe('done');
  expect(p.output).toBe('file contents');
});

test('TO7 — tool.error sets status=error and isError=true on the tool part', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  const callId = ToolCallId('tc-err');
  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  bus.emit('stream.event', {
    turnId: tid,
    event: { type: 'tool-call-start', id: callId, name: 'fs.read' },
  });
  bus.emit('stream.event', {
    turnId: tid,
    event: { type: 'tool-call-end', id: callId, input: {} },
  });
  bus.emit('tool.before', { turnId: tid, toolCallId: callId, tool: 'fs.read', input: {} });

  // emit tool.error — uses PolarisError shape, but observer only reads `error.message`.
  bus.emit('tool.error', {
    turnId: tid,
    toolCallId: callId,
    tool: 'fs.read',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    error: { code: 'EACCES', message: 'permission denied' } as any,
  });

  const p = observer.getSnapshot().turns[0]?.parts[0];
  if (p?.type !== 'tool') throw new Error('not tool');
  expect(p.status).toBe('error');
  expect(p.isError).toBe(true);
});

test('TO8 — usage.tick updates snapshot usage and costMicroUsd', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  bus.emit('usage.tick', {
    turnId: tid,
    usage: { ...ZERO_USAGE, inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    costMicroUsd: 1750,
  });
  const snap = observer.getSnapshot();
  expect(snap.usage.inputTokens).toBe(100);
  expect(snap.usage.outputTokens).toBe(50);
  expect(snap.costMicroUsd).toBe(1750);

  bus.emit('usage.tick', {
    turnId: tid,
    usage: { ...ZERO_USAGE, inputTokens: 200, outputTokens: 75, totalTokens: 275 },
    costMicroUsd: 3000,
  });
  expect(observer.getSnapshot().usage.inputTokens).toBe(200);
  expect(observer.getSnapshot().costMicroUsd).toBe(3000);
});

test('TO9 — turn.end marks turn done; clears currentTurnId; status returns to idle', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'hi' } });
  const finalUsage = { ...ZERO_USAGE, inputTokens: 10, outputTokens: 5, totalTokens: 15 };
  bus.emit('turn.end', { sessionId: sid, turnId: tid, usage: finalUsage });

  const snap = observer.getSnapshot();
  expect(snap.currentTurnId).toBeNull();
  expect(snap.status).toBe('idle');
  expect(snap.turns[0]?.status).toBe('done');
  expect(snap.turns[0]?.usage).toEqual(finalUsage);
});

test('TO10 — permission.ask populates pendingPermission; decided clears it', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  bus.emit('turn.start', { sessionId: sid, turnId: tid });

  bus.emit('permission.ask', {
    tool: 'fs.write',
    capabilities: ['fs:write:./src/**'],
    inputPreview: { path: 'a.ts' },
  });
  let snap = observer.getSnapshot();
  expect(snap.pendingPermission).toEqual({
    tool: 'fs.write',
    capabilities: ['fs:write:./src/**'],
    inputPreview: { path: 'a.ts' },
  });
  expect(snap.status).toBe('awaiting-permission');

  bus.emit('permission.decided', {
    tool: 'fs.write',
    decision: { outcome: 'allow', source: 'user' },
  });
  snap = observer.getSnapshot();
  expect(snap.pendingPermission).toBeNull();
  expect(snap.status).not.toBe('awaiting-permission');
});

test('TO11 — `error` events are appended to the errors array', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  bus.emit('error', new Error('rate limit'));
  bus.emit('error', new Error('parse failure'));
  const snap = observer.getSnapshot();
  expect(snap.errors.length).toBe(2);
  expect(snap.errors[0]?.message).toBe('rate limit');
  expect(snap.errors[1]?.message).toBe('parse failure');
  expect(typeof snap.errors[0]?.at).toBe('number');
});

test('TO12 — subscribe(listener) fires on every state change; unsubscribe stops it', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  let calls = 0;
  const unsub = observer.subscribe(() => calls++);

  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  expect(calls).toBe(1);
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'a' } });
  expect(calls).toBe(2);

  unsub();
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'b' } });
  expect(calls).toBe(2);
});

test('TO13 — getSnapshot() returns the same reference until state changes', () => {
  const bus = createEventBus<EngineEventMap>();
  using observer = createTranscriptObserver(bus);
  const a = observer.getSnapshot();
  const b = observer.getSnapshot();
  expect(b).toBe(a); // identical, no state change

  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  const c = observer.getSnapshot();
  expect(c).not.toBe(a); // state changed → new ref

  // Two consecutive snapshots after a no-op interval are equal by reference.
  const d = observer.getSnapshot();
  expect(d).toBe(c);
});

test('TO14 — Symbol.dispose unsubscribes from bus and freezes future events', () => {
  const bus = createEventBus<EngineEventMap>();
  const observer = createTranscriptObserver(bus);
  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  const before = observer.getSnapshot();
  expect(before.turns.length).toBe(1);

  observer[Symbol.dispose]();
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'late' } });
  bus.emit('turn.end', {
    sessionId: sid,
    turnId: tid,
    usage: { ...ZERO_USAGE, totalTokens: 999 },
  });
  // Snapshot frozen at the moment of dispose.
  expect(observer.getSnapshot()).toBe(before);
});
