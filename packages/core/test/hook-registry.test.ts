import { test, expect } from 'bun:test';
import {
  createEventBus,
  createHookRegistry,
  HookId,
  ToolCallId,
  TurnId,
  type EngineEventMap,
  type HookHandler,
  type ToolDef,
} from '../src/index.ts';

const dummyTool: ToolDef = {
  name: 'noop',
  description: '',
  inputSchema: { type: 'object', additionalProperties: false },
  async execute() {
    return null;
  },
};

function setup() {
  const bus = createEventBus<EngineEventMap>();
  const reg = createHookRegistry(bus);
  return { bus, reg };
}

test('H1 — registered handler runs on dispatch', async () => {
  const { reg } = setup();
  const seen: string[] = [];
  reg.register({
    id: HookId('h1'),
    event: 'tool.before',
    source: 'test',
    handler: () => {
      seen.push('ran');
    },
  } as HookHandler);
  await reg.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    turnId: TurnId('t'),
  });
  expect(seen).toEqual(['ran']);
});

test('H2 — handlers run in priority order (lower first)', async () => {
  const { reg } = setup();
  const order: string[] = [];
  reg.register({
    id: HookId('a'),
    event: 'tool.before',
    source: 'test',
    priority: 10,
    handler: () => void order.push('a'),
  } as HookHandler);
  reg.register({
    id: HookId('b'),
    event: 'tool.before',
    source: 'test',
    priority: 1,
    handler: () => void order.push('b'),
  } as HookHandler);
  reg.register({
    id: HookId('c'),
    event: 'tool.before',
    source: 'test',
    handler: () => void order.push('c'), // priority 0 default
  } as HookHandler);
  await reg.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    turnId: TurnId('t'),
  });
  expect(order).toEqual(['c', 'b', 'a']);
});

test('H3 — terminal action (deny) short-circuits remaining handlers', async () => {
  const { reg } = setup();
  let secondRan = false;
  reg.register({
    id: HookId('block'),
    event: 'tool.before',
    source: 'test',
    priority: 1,
    handler: () => ({ action: 'deny' as const, message: 'no' }),
  } as HookHandler);
  reg.register({
    id: HookId('after'),
    event: 'tool.before',
    source: 'test',
    priority: 2,
    handler: () => {
      secondRan = true;
    },
  } as HookHandler);
  const result = await reg.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    turnId: TurnId('t'),
  });
  expect(secondRan).toBe(false);
  if (result?.action === 'deny') {
    expect(result.message).toBe('no');
  } else {
    throw new Error('expected deny');
  }
});

test('H4 — every interception emits a hook.fired event (no invisible decisions)', async () => {
  const { bus, reg } = setup();
  const fired: string[] = [];
  bus.on('hook.fired', (e) => fired.push(`${e.event}:${e.action}`));
  reg.register({
    id: HookId('rewrite'),
    event: 'tool.before',
    source: 'test',
    handler: () => ({ action: 'rewrite-input' as const, input: { fixed: true } }),
  } as HookHandler);
  await reg.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    turnId: TurnId('t'),
  });
  expect(fired).toContain('tool.before:rewrite-input');
});

test('H5 — unregister removes the handler', async () => {
  const { reg } = setup();
  const seen: string[] = [];
  reg.register({
    id: HookId('go'),
    event: 'tool.after',
    source: 'test',
    handler: () => void seen.push('ran'),
  } as HookHandler);
  reg.unregister('go');
  await reg.dispatch('tool.after', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    output: null,
    durationMs: 0,
  });
  expect(seen).toEqual([]);
});

test('H6 — Disposable returned by register also unregisters', async () => {
  const { reg } = setup();
  const seen: string[] = [];
  const sub = reg.register({
    id: HookId('go'),
    event: 'tool.after',
    source: 'test',
    handler: () => void seen.push('ran'),
  } as HookHandler);
  sub[Symbol.dispose]();
  await reg.dispatch('tool.after', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    output: null,
    durationMs: 0,
  });
  expect(seen).toEqual([]);
});

test('H8 — unregisterByOwner removes only that owner\'s handlers', async () => {
  const { reg } = setup();
  const seen: string[] = [];
  reg.register({
    id: HookId('a1'),
    event: 'tool.before',
    source: 'plugin-a',
    handler: () => void seen.push('a1'),
  } as HookHandler);
  reg.register({
    id: HookId('a2'),
    event: 'tool.after',
    source: 'plugin-a',
    handler: () => void seen.push('a2'),
  } as HookHandler);
  reg.register({
    id: HookId('b1'),
    event: 'tool.before',
    source: 'plugin-b',
    handler: () => void seen.push('b1'),
  } as HookHandler);
  const removed = reg.unregisterByOwner('plugin-a');
  expect(removed).toBe(2);
  await reg.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    turnId: TurnId('t'),
  });
  expect(seen).toEqual(['b1']);
});

test('H7 — handler errors do not poison other handlers; surfaced on bus error', async () => {
  const { bus, reg } = setup();
  const errs: Error[] = [];
  bus.on('error', (e) => errs.push(e));
  reg.register({
    id: HookId('boom'),
    event: 'tool.before',
    source: 'test',
    priority: 1,
    handler: () => {
      throw new Error('handler oops');
    },
  } as HookHandler);
  let secondRan = false;
  reg.register({
    id: HookId('ok'),
    event: 'tool.before',
    source: 'test',
    priority: 2,
    handler: () => {
      secondRan = true;
    },
  } as HookHandler);
  await reg.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    turnId: TurnId('t'),
  });
  expect(secondRan).toBe(true);
  expect(errs[0]?.message).toBe('handler oops');
});
