import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  createEngine,
  ToolCallId,
  TurnId,
  type ToolDef,
} from '../src/index.ts';
import { registerConfigHooks } from '../src/runtime/config-hooks.ts';

const HOOK_DIR = resolve(import.meta.dir, 'fixtures');

const dummyTool: ToolDef = {
  name: 'noop.test',
  description: '',
  inputSchema: { type: 'object', additionalProperties: false },
  async execute() {
    return null;
  },
};

test('HC1 — registerConfigHooks registers a HookHandler that fires on dispatch', async () => {
  await using engine = createEngine({ storagePath: ':memory:' });
  const result = registerConfigHooks(engine, [
    { event: 'tool.before', command: `bun run ${HOOK_DIR}/hook-continue.ts` },
  ]);
  expect(result.registered).toBe(1);
  expect(engine.hooks.list('tool.before').length).toBe(1);

  const r = await engine.hooks.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    turnId: TurnId('t'),
  });
  expect(r === undefined || (r as { action: string }).action === 'continue').toBe(true);
});

test('HC3 — `{"action":"deny","message":...}` short-circuits dispatch with deny', async () => {
  await using engine = createEngine({ storagePath: ':memory:' });
  registerConfigHooks(engine, [
    { event: 'tool.before', command: `bun run ${HOOK_DIR}/hook-deny.ts` },
  ]);
  const r = await engine.hooks.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    turnId: TurnId('t'),
  });
  expect(r?.action).toBe('deny');
  if (r?.action === 'deny') {
    expect(r.message).toBe('policy violation');
  }
});

test('HC4 — `{"action":"rewrite-input",...}` rewrites the tool input', async () => {
  await using engine = createEngine({ storagePath: ':memory:' });
  registerConfigHooks(engine, [
    { event: 'tool.before', command: `bun run ${HOOK_DIR}/hook-rewrite.ts` },
  ]);
  const r = await engine.hooks.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: { original: true },
    turnId: TurnId('t'),
  });
  expect(r?.action).toBe('rewrite-input');
  if (r?.action === 'rewrite-input') {
    expect(r.input).toEqual({ sanitized: true });
    expect(r.note).toBe('normalized');
  }
});

test('HC5 — hook timeout kills the shell and the dispatch survives', async () => {
  await using engine = createEngine({ storagePath: ':memory:' });
  registerConfigHooks(engine, [
    {
      event: 'tool.before',
      command: 'sleep 5; echo "{\\"action\\":\\"deny\\",\\"message\\":\\"never reached\\"}"',
      timeoutMs: 200,
    },
  ]);
  const fires: string[] = [];
  engine.bus.on('hook.fired', (e) => fires.push(e.action));

  const r = await engine.hooks.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    turnId: TurnId('t'),
  });
  // Hook didn't return a terminal action — dispatch falls through.
  expect(r === undefined || r.action === 'continue').toBe(true);
  expect(fires).toContain('timeout');
});

test('HC6 — toolMatch glob filters which tools trigger the hook', async () => {
  await using engine = createEngine({ storagePath: ':memory:' });
  registerConfigHooks(engine, [
    {
      event: 'tool.before',
      command: `bun run ${HOOK_DIR}/hook-deny.ts`,
      toolMatch: 'fs.*',
    },
  ]);

  const fsTool: ToolDef = { ...dummyTool, name: 'fs.read' };
  const otherTool: ToolDef = { ...dummyTool, name: 'shell.run' };

  // fs.read matches → hook fires → deny.
  const a = await engine.hooks.dispatch('tool.before', {
    toolCallId: ToolCallId('tc1'),
    tool: fsTool,
    input: {},
    turnId: TurnId('t'),
  });
  expect(a?.action).toBe('deny');

  // shell.run does not match → hook is a no-op.
  const b = await engine.hooks.dispatch('tool.before', {
    toolCallId: ToolCallId('tc2'),
    tool: otherTool,
    input: {},
    turnId: TurnId('t'),
  });
  expect(b === undefined || b.action === 'continue').toBe(true);
});

test('HC7 — every config hook is owned by `config` and yanks together', async () => {
  await using engine = createEngine({ storagePath: ':memory:' });
  registerConfigHooks(engine, [
    { event: 'tool.before', command: 'true' },
    { event: 'tool.after', command: 'true' },
    { event: 'session.start', command: 'true' },
  ]);
  expect(engine.hooks.list().length).toBe(3);
  const removed = engine.hooks.unregisterByOwner('config');
  expect(removed).toBe(3);
  expect(engine.hooks.list().length).toBe(0);
});

test('HC8 — hook decisions are surfaced on hook.fired (no invisible blocks)', async () => {
  await using engine = createEngine({ storagePath: ':memory:' });
  registerConfigHooks(engine, [
    { event: 'tool.before', command: `bun run ${HOOK_DIR}/hook-deny.ts` },
  ]);
  const fired: Array<{ event: string; action: string }> = [];
  engine.bus.on('hook.fired', (e) => fired.push({ event: e.event, action: e.action }));

  await engine.hooks.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    turnId: TurnId('t'),
  });
  expect(fired.some((f) => f.event === 'tool.before' && f.action === 'deny')).toBe(true);
});

test('HC2 — hook spawns the shell and receives the event payload as JSON on stdin', async () => {
  const tmp = mkdtempSync(`${tmpdir()}/polaris-hook-test-`);
  const recordPath = resolve(tmp, 'received.json');
  try {
    await using engine = createEngine({ storagePath: ':memory:' });
    registerConfigHooks(engine, [
      {
        event: 'tool.before',
        command: `RECORD_TO='${recordPath}' bun run ${HOOK_DIR}/hook-record.ts`,
      },
    ]);

    await engine.hooks.dispatch('tool.before', {
      toolCallId: ToolCallId('tc-42'),
      tool: dummyTool,
      input: { foo: 'bar' },
      turnId: TurnId('t-1'),
    });

    const recorded = JSON.parse(readFileSync(recordPath, 'utf8')) as {
      event: string;
      payload: { tool: { name: string }; input: { foo: string } };
    };
    expect(recorded.event).toBe('tool.before');
    expect(recorded.payload.tool.name).toBe('noop.test');
    expect(recorded.payload.input.foo).toBe('bar');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
