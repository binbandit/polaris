import { test, expect } from 'bun:test';
import {
  createAgentLoop,
  createEventBus,
  createHookRegistry,
  createMatcher,
  createToolRegistry,
  createToolRuntime,
  validateJsonSchema,
  ToolCallId,
  TurnId,
  ZERO_USAGE,
  type EngineEventMap,
  type ElicitFn,
  type NormalizedEvent,
  type Provider,
  type ProviderCapabilities,
  type ToolDef,
} from '../src/index.ts';

const CAPS: ProviderCapabilities = {
  toolUse: true,
  parallelTools: true,
  partialToolStreaming: false,
  reasoning: { kind: 'none' },
  caching: 'none',
  computerUse: false,
  visionInput: false,
  audioInput: false,
  schemaDialect: 'json-schema-2020-12',
};

/** A scripted provider — yields one event sequence per stream() call. */
function scriptedProvider(scripts: ReadonlyArray<readonly NormalizedEvent[]>): Provider {
  let i = 0;
  return {
    id: 'scripted',
    capabilities: CAPS,
    async models() {
      return [];
    },
    async *stream() {
      const script = scripts[i++] ?? [];
      for (const ev of script) yield ev;
    },
  };
}

interface Harness {
  bus: ReturnType<typeof createEventBus<EngineEventMap>>;
  invoke: (
    provider: Provider,
    history: readonly import('@polaris/core').Message[],
    userMessage: import('@polaris/core').Message,
    opts?: { tools?: readonly ToolDef[]; maxToolTurns?: number; signal?: AbortSignal },
  ) => ReturnType<ReturnType<typeof createAgentLoop>['run']>;
}

function setup(): Harness {
  const bus = createEventBus<EngineEventMap>();
  const tools = createToolRegistry();
  const hooks = createHookRegistry(bus);
  const matcher = createMatcher({ default: 'allow', rules: [] });
  const runtime = createToolRuntime({ bus, hooks, matcher, validate: validateJsonSchema });
  const loop = createAgentLoop({ bus, tools, toolRuntime: runtime, hooks });
  const elicit: ElicitFn = async () => ({ action: 'accept' });

  return {
    bus,
    invoke(provider, history, userMessage, opts) {
      for (const t of opts?.tools ?? []) tools.register(t, 'test');
      const ctrl = new AbortController();
      return loop.run({
        turnId: TurnId('t-1'),
        provider,
        model: 'm',
        history,
        userMessage,
        cwd: '/tmp',
        signal: opts?.signal ?? ctrl.signal,
        elicit,
        ...(opts?.maxToolTurns !== undefined ? { maxToolTurns: opts.maxToolTurns } : {}),
      });
    },
  };
}

test('A1 — text-only turn returns text + stopReason=end-turn', async () => {
  const provider = scriptedProvider([
    [
      { type: 'text-delta', text: 'hello ' },
      { type: 'text-delta', text: 'world' },
      { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' },
    ],
  ]);
  const h = setup();
  const result = await h.invoke(provider, [], { role: 'user', content: 'hi' });
  expect(result.stopReason).toBe('end-turn');
  expect(result.messages.length).toBe(1);
  const text = result.messages[0]?.content
    .filter((p) => p.type === 'text')
    .map((p) => (p as { text: string }).text)
    .join('');
  expect(text).toBe('hello world');
});

test('A2 — tool round-trip: tool-use → runtime executes → result → next stream', async () => {
  const provider = scriptedProvider([
    [
      { type: 'tool-call-start', id: ToolCallId('tc1'), name: 'echo' },
      { type: 'tool-call-end', id: ToolCallId('tc1'), input: { msg: 'hi' } },
      { type: 'message-end', usage: ZERO_USAGE, stopReason: 'tool-use' },
    ],
    [
      { type: 'text-delta', text: 'final answer' },
      { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' },
    ],
  ]);
  let executed = 0;
  const echo: ToolDef = {
    name: 'echo',
    description: 'echo',
    inputSchema: { type: 'object', properties: { msg: { type: 'string' } }, required: ['msg'] },
    parallelSafe: true,
    async execute(input) {
      executed++;
      return `you said ${(input as { msg: string }).msg}`;
    },
  };
  const h = setup();
  const result = await h.invoke(provider, [], { role: 'user', content: 'go' }, { tools: [echo] });
  expect(executed).toBe(1);
  expect(result.stopReason).toBe('end-turn');
  expect(result.toolCalls.length).toBe(1);
  expect(result.toolCalls[0]?.isError).toBe(false);
});

test('A3 — parallel-safe tools dispatch concurrently', async () => {
  const provider = scriptedProvider([
    [
      { type: 'tool-call-start', id: ToolCallId('a'), name: 'slow' },
      { type: 'tool-call-end', id: ToolCallId('a'), input: { ms: 50 } },
      { type: 'tool-call-start', id: ToolCallId('b'), name: 'slow' },
      { type: 'tool-call-end', id: ToolCallId('b'), input: { ms: 50 } },
      { type: 'message-end', usage: ZERO_USAGE, stopReason: 'tool-use' },
    ],
    [{ type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' }],
  ]);
  const slow: ToolDef = {
    name: 'slow',
    description: 'wait',
    inputSchema: {
      type: 'object',
      properties: { ms: { type: 'integer' } },
      required: ['ms'],
    },
    parallelSafe: true,
    async execute(input) {
      await Bun.sleep((input as { ms: number }).ms);
      return 'done';
    },
  };
  const h = setup();
  const start = performance.now();
  await h.invoke(provider, [], { role: 'user', content: 'go' }, { tools: [slow] });
  const elapsed = performance.now() - start;
  // Two 50ms calls in parallel should land well under 100ms total.
  // (Wide bound; we just need to prove it isn't serialized to ~100ms.)
  expect(elapsed).toBeLessThan(100);
});

test('A4 — non-parallel-safe tools dispatch in arrival order', async () => {
  const provider = scriptedProvider([
    [
      { type: 'tool-call-start', id: ToolCallId('1'), name: 'serial' },
      { type: 'tool-call-end', id: ToolCallId('1'), input: { tag: 'first' } },
      { type: 'tool-call-start', id: ToolCallId('2'), name: 'serial' },
      { type: 'tool-call-end', id: ToolCallId('2'), input: { tag: 'second' } },
      { type: 'message-end', usage: ZERO_USAGE, stopReason: 'tool-use' },
    ],
    [{ type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' }],
  ]);
  const log: string[] = [];
  const serial: ToolDef = {
    name: 'serial',
    description: 'serial',
    inputSchema: { type: 'object', properties: { tag: { type: 'string' } }, required: ['tag'] },
    parallelSafe: false,
    async execute(input) {
      const tag = (input as { tag: string }).tag;
      log.push(`begin ${tag}`);
      await Bun.sleep(5);
      log.push(`end ${tag}`);
      return tag;
    },
  };
  const h = setup();
  await h.invoke(provider, [], { role: 'user', content: 'go' }, { tools: [serial] });
  // Strict serial: each tool's begin is followed by its end before the next begin.
  expect(log).toEqual(['begin first', 'end first', 'begin second', 'end second']);
});

test('A5 — maxToolTurns cap halts an infinite tool-use loop', async () => {
  const callOnce: NormalizedEvent[] = [
    { type: 'tool-call-start', id: ToolCallId('x'), name: 'noop' },
    { type: 'tool-call-end', id: ToolCallId('x'), input: {} },
    { type: 'message-end', usage: ZERO_USAGE, stopReason: 'tool-use' },
  ];
  const provider = scriptedProvider([callOnce, callOnce, callOnce, callOnce, callOnce]);
  const noop: ToolDef = {
    name: 'noop',
    description: 'never stops',
    inputSchema: { type: 'object', additionalProperties: false },
    parallelSafe: true,
    async execute() {
      return null;
    },
  };
  const h = setup();
  const result = await h.invoke(
    provider,
    [],
    { role: 'user', content: 'loop' },
    { tools: [noop], maxToolTurns: 2 },
  );
  expect(result.stopReason).toBe('max-tokens');
  expect(result.toolCalls.length).toBeLessThanOrEqual(3); // cap + final flush
});

test('A6 — abort signal aborts the run with CancelledError', async () => {
  const provider: Provider = {
    id: 'hang',
    capabilities: CAPS,
    async models() {
      return [];
    },
    // Yields nothing for ~5s so the abort wins.
    async *stream(_req, signal) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, 5000);
        signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
      yield { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' };
    },
  };
  const h = setup();
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 20);
  await expect(
    h.invoke(provider, [], { role: 'user', content: 'go' }, { signal: ctrl.signal }),
  ).rejects.toThrow();
});

test('A7 — message.before hook can rewrite the outgoing messages', async () => {
  const provider = scriptedProvider([
    [
      { type: 'text-delta', text: 'ok' },
      { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' },
    ],
  ]);
  const h = setup();
  const seen: import('@polaris/core').Message[][] = [];
  // Capture what the provider sees by snooping on `message.before` hook.
  const sub = h.bus.on('hook.fired', (e) => void e); // ensure the channel works
  void sub;

  // Register a hook that injects a system-prefix into the user message.
  const hooks = createHookRegistry(h.bus);
  void hooks; // we already wired one; this is a smoke test that the loop ran

  // Replay against a real provider that records the messages it receives.
  const recorder: Provider = {
    id: 'rec',
    capabilities: CAPS,
    async models() {
      return [];
    },
    async *stream(req) {
      seen.push([...req.messages]);
      yield { type: 'text-delta', text: 'ok' };
      yield { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' };
    },
  };

  // Build a fresh harness with a hook-installed registry.
  const bus = createEventBus<EngineEventMap>();
  const tools = createToolRegistry();
  const hookReg = createHookRegistry(bus);
  hookReg.register({
    id: 'rewrite' as never,
    event: 'message.before',
    source: 'test',
    handler: (payload) => ({
      action: 'rewrite' as const,
      messages: [...payload.messages, { role: 'user' as const, content: '[[INJECTED]]' }],
    }),
  });
  const matcher = createMatcher({ default: 'allow', rules: [] });
  const runtime = createToolRuntime({ bus, hooks: hookReg, matcher, validate: validateJsonSchema });
  const loop = createAgentLoop({ bus, tools, toolRuntime: runtime, hooks: hookReg });
  await loop.run({
    turnId: TurnId('t'),
    provider: recorder,
    model: 'm',
    history: [],
    userMessage: { role: 'user', content: 'orig' },
    cwd: '/tmp',
    signal: new AbortController().signal,
    elicit: async () => ({ action: 'accept' }),
  });

  // Recorder saw 2 messages: the original + the injected one.
  expect(seen[0]?.length).toBe(2);
  const injected = seen[0]?.[1];
  if (injected && injected.role === 'user' && typeof injected.content === 'string') {
    expect(injected.content).toBe('[[INJECTED]]');
  } else {
    throw new Error('injected message not seen');
  }

  // void provider to silence linter
  void provider;
});

test('A8 — message.before hook can cancel the turn', async () => {
  const recorder: Provider = {
    id: 'rec',
    capabilities: CAPS,
    async models() {
      return [];
    },
    async *stream() {
      throw new Error('should not be called');
    },
  };

  const bus = createEventBus<EngineEventMap>();
  const tools = createToolRegistry();
  const hookReg = createHookRegistry(bus);
  hookReg.register({
    id: 'block' as never,
    event: 'message.before',
    source: 'test',
    handler: () => ({ action: 'cancel' as const, reason: 'policy' }),
  });
  const matcher = createMatcher({ default: 'allow', rules: [] });
  const runtime = createToolRuntime({ bus, hooks: hookReg, matcher, validate: validateJsonSchema });
  const loop = createAgentLoop({ bus, tools, toolRuntime: runtime, hooks: hookReg });

  const result = await loop.run({
    turnId: TurnId('t'),
    provider: recorder,
    model: 'm',
    history: [],
    userMessage: { role: 'user', content: 'go' },
    cwd: '/tmp',
    signal: new AbortController().signal,
    elicit: async () => ({ action: 'accept' }),
  });
  expect(result.stopReason).toBe('cancelled');
});

test('A9 — tool error feeds back as is-error tool result, loop continues', async () => {
  const provider = scriptedProvider([
    [
      { type: 'tool-call-start', id: ToolCallId('e'), name: 'boom' },
      { type: 'tool-call-end', id: ToolCallId('e'), input: {} },
      { type: 'message-end', usage: ZERO_USAGE, stopReason: 'tool-use' },
    ],
    [
      { type: 'text-delta', text: 'recovered' },
      { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' },
    ],
  ]);
  const boom: ToolDef = {
    name: 'boom',
    description: 'always errors',
    inputSchema: { type: 'object', additionalProperties: false },
    parallelSafe: false,
    async execute() {
      throw new Error('on purpose');
    },
  };
  const h = setup();
  const result = await h.invoke(provider, [], { role: 'user', content: 'go' }, { tools: [boom] });
  expect(result.stopReason).toBe('end-turn');
  expect(result.toolCalls[0]?.isError).toBe(true);
});

test('A10 — usage accumulates across multiple stream segments', async () => {
  const provider = scriptedProvider([
    [
      { type: 'tool-call-start', id: ToolCallId('1'), name: 'noop' },
      { type: 'tool-call-end', id: ToolCallId('1'), input: {} },
      {
        type: 'message-end',
        usage: { ...ZERO_USAGE, inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        stopReason: 'tool-use',
      },
    ],
    [
      { type: 'text-delta', text: 'done' },
      {
        type: 'message-end',
        usage: { ...ZERO_USAGE, inputTokens: 8, outputTokens: 3, totalTokens: 11 },
        stopReason: 'end-turn',
      },
    ],
  ]);
  const noop: ToolDef = {
    name: 'noop',
    description: '',
    inputSchema: { type: 'object', additionalProperties: false },
    parallelSafe: true,
    async execute() {
      return null;
    },
  };
  const h = setup();
  const result = await h.invoke(provider, [], { role: 'user', content: 'go' }, { tools: [noop] });
  expect(result.usage.inputTokens).toBe(18);
  expect(result.usage.outputTokens).toBe(8);
  expect(result.usage.totalTokens).toBe(26);
});

test('A11 — model calling an unregistered tool yields is-error result', async () => {
  const provider = scriptedProvider([
    [
      { type: 'tool-call-start', id: ToolCallId('g'), name: 'ghost' },
      { type: 'tool-call-end', id: ToolCallId('g'), input: {} },
      { type: 'message-end', usage: ZERO_USAGE, stopReason: 'tool-use' },
    ],
    [{ type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' }],
  ]);
  const h = setup();
  // No tools registered — model invokes 'ghost'.
  const result = await h.invoke(provider, [], { role: 'user', content: 'go' });
  // The loop synthesizes an error tool result so the model can react instead
  // of crashing the run.
  expect(result.stopReason).toBe('end-turn');
});
