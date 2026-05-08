import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  createAgent,
  createCostTracker,
  ZERO_USAGE,
  type NormalizedEvent,
  type Provider,
  type ProviderCapabilities,
  type Usage,
} from '@/index.ts';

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

function scripted(scripts: ReadonlyArray<readonly NormalizedEvent[]>): Provider {
  let i = 0;
  return {
    id: 'scripted',
    capabilities: CAPS,
    async models() {
      return [
        {
          id: 'm',
          displayName: 'm',
          contextWindow: 100_000,
          maxOutputTokens: 1000,
          // 1 USD per million input, 1 USD per million output — easy math.
          pricing: { inputPerMTok: 1, outputPerMTok: 1, cacheReadPerMTok: 0, cacheWritePerMTok: 0 },
          capabilities: {},
        },
      ];
    },
    async *stream() {
      const s = scripts[i++] ?? [];
      for (const ev of s) yield ev;
    },
  };
}

function tmpRoot() {
  const cwd = mkdtempSync(`${tmpdir()}/polaris-cost-e2e-`);
  return { cwd, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

const u = (input: number, output: number): Usage => ({
  inputTokens: input,
  outputTokens: output,
  cacheReadInputTokens: 0,
  cacheWriteInputTokens: 0,
  reasoningTokens: 0,
  totalTokens: input + output,
});

test('CT-E2E1 — meter shows monotonically increasing cost across tool round-trips', async () => {
  // Two LLM calls in one turn:
  //   Call 1 ends with 1000 in / 500 out
  //   Call 2 ends with 800 in / 200 out  (this stream alone)
  // Total turn usage: 1800 in / 700 out
  // The meter must NEVER show less than what it just showed — within a turn,
  // cost is monotonically non-decreasing.
  const { cwd, cleanup } = tmpRoot();
  try {
    const noopTool = {
      name: 'noop.test',
      description: 'no-op',
      inputSchema: { type: 'object', additionalProperties: false },
      parallelSafe: true,
      async execute() {
        return null;
      },
    };
    const provider = scripted([
      [
        // Mid-stream tick + final usage.
        { type: 'usage', usage: u(500, 250) },
        { type: 'usage', usage: u(1000, 500) },
        { type: 'tool-call-start', id: 'tc1' as never, name: 'noop.test' },
        { type: 'tool-call-end', id: 'tc1' as never, input: {} },
        { type: 'message-end', usage: u(1000, 500), stopReason: 'tool-use' },
      ],
      [
        // Second LLM call, much smaller usage.
        { type: 'usage', usage: u(400, 100) },
        { type: 'usage', usage: u(800, 200) },
        { type: 'message-end', usage: u(800, 200), stopReason: 'end-turn' },
      ],
    ]);
    await using agent = await createAgent({
      provider,
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 's.sqlite'),
      loadSkillsFromDisk: false,
      policy: { default: 'allow', rules: [] },
    });
    // Register the tool the model invokes.
    agent.tools.register(noopTool, 'test');

    using meter = createCostTracker(agent.bus);
    const tickValues: Array<{ input: number; output: number; cost: number }> = [];
    agent.bus.on('usage.tick', (e) => {
      tickValues.push({
        input: e.usage.inputTokens,
        output: e.usage.outputTokens,
        cost: e.costMicroUsd,
      });
    });

    const result = await agent.prompt('go');

    // The cost meter should match the run's final usage exactly — no drift.
    expect(result.usage.inputTokens).toBe(1800);
    expect(result.usage.outputTokens).toBe(700);

    // Every tick must be >= the prior tick. THIS is the cross-stream
    // monotonicity invariant. If the agent loop emits per-stream ticks
    // (current bug), the meter would visibly drop when stream 2 begins.
    for (let i = 1; i < tickValues.length; i++) {
      const prev = tickValues[i - 1];
      const cur = tickValues[i];
      if (!prev || !cur) continue;
      expect(cur.input).toBeGreaterThanOrEqual(prev.input);
      expect(cur.output).toBeGreaterThanOrEqual(prev.output);
      expect(cur.cost).toBeGreaterThanOrEqual(prev.cost);
    }

    // The meter's final state should equal the run result.
    expect(meter.usage.inputTokens).toBe(1800);
    expect(meter.usage.outputTokens).toBe(700);
  } finally {
    cleanup();
  }
});

test('CT-E2E2 — budget exceeded triggers AbortController, run halts', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    // A 50-step infinite tool-loop, but budget caps it well below.
    const noopTool = {
      name: 'noop.test',
      description: 'no-op',
      inputSchema: { type: 'object', additionalProperties: false },
      parallelSafe: true,
      async execute() {
        return null;
      },
    };
    const oneToolCall = (cum: Usage): readonly NormalizedEvent[] => [
      { type: 'usage', usage: cum },
      { type: 'tool-call-start', id: ('tc' + cum.inputTokens) as never, name: 'noop.test' },
      { type: 'tool-call-end', id: ('tc' + cum.inputTokens) as never, input: {} },
      { type: 'message-end', usage: cum, stopReason: 'tool-use' },
    ];
    // Each script returns 100k tokens — at $1/MTok = $0.0001/turn well below 1 cent
    // until turn 100. Budget 5000 µUSD = $0.005 should halt around turn 50.
    const scripts: NormalizedEvent[][] = [];
    for (let i = 0; i < 100; i++) scripts.push([...oneToolCall(u((i + 1) * 1000, 0))]);
    scripts.push([{ type: 'message-end', usage: u(0, 0), stopReason: 'end-turn' }]);

    const provider = scripted(scripts);
    await using agent = await createAgent({
      provider,
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 's.sqlite'),
      loadSkillsFromDisk: false,
      policy: { default: 'allow', rules: [] },
    });
    agent.tools.register(noopTool, 'test');

    let exceededFired = false;
    const ctrl = new AbortController();
    using _meter = createCostTracker(agent.bus, {
      budgetMicroUsd: 5_000, // $0.005
      onBudgetExceeded: () => {
        exceededFired = true;
        ctrl.abort();
      },
    });

    // Will throw (CancelledError) when ctrl aborts.
    await expect(
      agent.run({ text: 'loop', signal: ctrl.signal, maxToolTurns: 200 }),
    ).rejects.toThrow();
    expect(exceededFired).toBe(true);
  } finally {
    cleanup();
  }
});
