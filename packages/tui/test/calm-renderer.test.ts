import { test, expect } from 'bun:test';
import {
  createEventBus,
  type EngineEventMap,
  SessionId,
  ToolCallId,
  TurnId,
  ZERO_USAGE,
} from '@polaris/sdk';
import { createCalmRenderer } from '@/calm-renderer.ts';

const sid = SessionId('s');
const tid = TurnId('t');

interface FakeWriter {
  readonly write: (chunk: string) => void;
  readonly output: () => string;
}

function makeWriter(): FakeWriter {
  let buf = '';
  return {
    write: (c) => {
      buf += c;
    },
    output: () => buf,
  };
}

test('R1 — text-delta streams through with assistant header and indent', () => {
  const bus = createEventBus<EngineEventMap>();
  const w = makeWriter();
  using _r = createCalmRenderer({ bus, write: w.write, width: 80 });

  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'Hello' } });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: ', world.' } });

  // Header + indent + accumulated text — no newline yet (turn still streaming).
  expect(w.output()).toBe('assistant\n  Hello, world.');
});

test('R2 — tool-call-end emits the rendered tool line on its own row', () => {
  const bus = createEventBus<EngineEventMap>();
  const w = makeWriter();
  using _r = createCalmRenderer({ bus, write: w.write, width: 80 });
  const callId = ToolCallId('tc-1');

  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'Reading.' } });
  bus.emit('stream.event', {
    turnId: tid,
    event: { type: 'tool-call-start', id: callId, name: 'fs.read' },
  });
  bus.emit('stream.event', {
    turnId: tid,
    event: { type: 'tool-call-end', id: callId, input: { path: 'a.ts' } },
  });

  // Reading. (text), newline, then "  →  fs.read  a.ts" on its own line.
  expect(w.output()).toContain('  Reading.\n');
  expect(w.output()).toContain('  →  fs.read  a.ts');
});

test('R3 — turn.end writes the summary line', () => {
  const bus = createEventBus<EngineEventMap>();
  const w = makeWriter();
  using _r = createCalmRenderer({ bus, write: w.write, width: 80 });

  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'Done.' } });
  bus.emit('usage.tick', {
    turnId: tid,
    usage: { ...ZERO_USAGE, inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    costMicroUsd: 1500,
  });
  bus.emit('turn.end', {
    sessionId: sid,
    turnId: tid,
    usage: { ...ZERO_USAGE, inputTokens: 100, outputTokens: 50, totalTokens: 150 },
  });

  const out = w.output();
  // Summary contains stop reason + usage + cost.
  expect(out).toContain('end-turn');
  expect(out).toContain('100 in');
  expect(out).toContain('50 out');
  expect(out).toContain('$0.0015');
});

test('R4 — bus error event writes a formatted error line', () => {
  const bus = createEventBus<EngineEventMap>();
  const w = makeWriter();
  using _r = createCalmRenderer({ bus, write: w.write, width: 80 });
  bus.emit('error', new Error('rate limit'));
  expect(w.output()).toContain('error');
  expect(w.output()).toContain('rate limit');
});

test('R5 — Symbol.dispose unsubscribes; subsequent events go nowhere', () => {
  const bus = createEventBus<EngineEventMap>();
  const w = makeWriter();
  const r = createCalmRenderer({ bus, write: w.write, width: 80 });
  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  const before = w.output();
  r[Symbol.dispose]();
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'x' } });
  expect(w.output()).toBe(before);
});

test('R6 — interleaved text → tool → text returns to text indent on a new line', () => {
  const bus = createEventBus<EngineEventMap>();
  const w = makeWriter();
  using _r = createCalmRenderer({ bus, write: w.write, width: 80 });
  const callId = ToolCallId('tc');

  bus.emit('turn.start', { sessionId: sid, turnId: tid });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'before' } });
  bus.emit('stream.event', {
    turnId: tid,
    event: { type: 'tool-call-start', id: callId, name: 'fs.read' },
  });
  bus.emit('stream.event', {
    turnId: tid,
    event: { type: 'tool-call-end', id: callId, input: { path: 'a' } },
  });
  bus.emit('stream.event', { turnId: tid, event: { type: 'text-delta', text: 'after' } });

  const out = w.output();
  // 'before' on text line; tool line; 'after' indented again.
  const lines = out.split('\n');
  expect(lines.some((l) => l === '  before')).toBe(true);
  expect(lines.some((l) => l.startsWith('  →  fs.read'))).toBe(true);
  expect(lines.some((l) => l === '  after')).toBe(true);
});
