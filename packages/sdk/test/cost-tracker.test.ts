import { test, expect } from 'bun:test';
import {
  createCostTracker,
  createEventBus,
  type EngineEventMap,
  TurnId,
  ZERO_USAGE,
} from '@/index.ts';

function tick(
  bus: ReturnType<typeof createEventBus<EngineEventMap>>,
  usage: Partial<{
    inputTokens: number;
    outputTokens: number;
    cacheReadInputTokens: number;
    cacheWriteInputTokens: number;
    reasoningTokens: number;
    totalTokens: number;
  }>,
  costMicroUsd: number,
) {
  bus.emit('usage.tick', {
    turnId: TurnId('t'),
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheWriteInputTokens: 0,
      reasoningTokens: 0,
      totalTokens: 0,
      ...usage,
    },
    costMicroUsd,
  });
}

test('CT1 — createCostTracker accumulates totals from usage.tick events', () => {
  const bus = createEventBus<EngineEventMap>();
  using tracker = createCostTracker(bus);
  expect(tracker.usage).toEqual(ZERO_USAGE);
  expect(tracker.costMicroUsd).toBe(0);

  tick(bus, { inputTokens: 100, outputTokens: 50, totalTokens: 150 }, 1750);
  expect(tracker.usage.inputTokens).toBe(100);
  expect(tracker.usage.outputTokens).toBe(50);
  expect(tracker.costMicroUsd).toBe(1750);
});

test('CT2 — tracks every token category; later tick overwrites (cumulative semantics)', () => {
  const bus = createEventBus<EngineEventMap>();
  using tracker = createCostTracker(bus);
  tick(bus, { inputTokens: 100, outputTokens: 50, totalTokens: 150 }, 1000);
  tick(
    bus,
    {
      inputTokens: 200,
      outputTokens: 100,
      cacheReadInputTokens: 50,
      reasoningTokens: 30,
      totalTokens: 380,
    },
    3500,
  );
  // Provider sends cumulative usage per turn; tracker reflects latest.
  expect(tracker.usage.inputTokens).toBe(200);
  expect(tracker.usage.cacheReadInputTokens).toBe(50);
  expect(tracker.usage.reasoningTokens).toBe(30);
  expect(tracker.costMicroUsd).toBe(3500);
});

test('CT3 — contextPct = (input + cached) / contextWindow', () => {
  const bus = createEventBus<EngineEventMap>();
  using tracker = createCostTracker(bus, { contextWindow: 200_000 });
  tick(bus, { inputTokens: 5_000, cacheReadInputTokens: 1_000, totalTokens: 6_000 }, 100);
  expect(tracker.contextPct).toBeCloseTo(0.03, 4); // 6_000 / 200_000
});

test('CT3b — contextPct is 0 without a contextWindow', () => {
  const bus = createEventBus<EngineEventMap>();
  using tracker = createCostTracker(bus);
  tick(bus, { inputTokens: 9999 }, 0);
  expect(tracker.contextPct).toBe(0);
});

test('CT4 — onBudgetWarn fires once at 80% (default warnAt)', () => {
  const bus = createEventBus<EngineEventMap>();
  let warns = 0;
  using tracker = createCostTracker(bus, {
    budgetMicroUsd: 1_000_000,
    onBudgetWarn: () => warns++,
  });
  tick(bus, {}, 700_000);
  expect(warns).toBe(0);
  tick(bus, {}, 850_000);
  expect(warns).toBe(1);
  tick(bus, {}, 900_000);
  expect(warns).toBe(1);
  void tracker;
});

test('CT5 — onBudgetExceeded fires once when crossing 100%', () => {
  const bus = createEventBus<EngineEventMap>();
  let exceeded = 0;
  let lastSnapshot: { fraction?: number } = {};
  using tracker = createCostTracker(bus, {
    budgetMicroUsd: 500_000,
    onBudgetExceeded: (s) => {
      exceeded++;
      lastSnapshot = s;
    },
  });
  tick(bus, {}, 250_000);
  expect(exceeded).toBe(0);
  tick(bus, {}, 600_000);
  expect(exceeded).toBe(1);
  expect(lastSnapshot.fraction).toBeGreaterThan(1);
  tick(bus, {}, 700_000);
  expect(exceeded).toBe(1);
  void tracker;
});

test('CT6 — Symbol.dispose unsubscribes; subsequent ticks frozen', () => {
  const bus = createEventBus<EngineEventMap>();
  const tracker = createCostTracker(bus);
  tick(bus, { inputTokens: 100 }, 1000);
  tracker[Symbol.dispose]();
  tick(bus, { inputTokens: 9_999_999 }, 99_999_999);
  expect(tracker.usage.inputTokens).toBe(100);
  expect(tracker.costMicroUsd).toBe(1000);
});
