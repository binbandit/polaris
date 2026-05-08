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
