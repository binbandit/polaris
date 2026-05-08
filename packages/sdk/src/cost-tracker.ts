import type { EngineEventMap, EventBus, ModelPricing, Usage } from '@polaris/core';
import { ZERO_USAGE } from '@polaris/core';

/**
 * Live cost & budget tracker. Subscribes to the engine bus's `usage.tick`
 * channel and maintains running totals so the host (CLI / TUI / web)
 * always has a current snapshot to render.
 *
 * Why this matters — research turned up "cost opacity" as the #1
 * universal complaint across every existing harness. Claude Code drains
 * 5x faster than expected. Cursor users hit $2k/week before noticing.
 * Goose users get blindsided. Polaris's design tenet was "live tokens,
 * dollars, budget remaining on every turn, default-on" — this is the
 * Module that backs that promise.
 *
 * Optional budget callbacks fire once when the running cost crosses
 * the warn / exceeded thresholds. The CLI uses these to print a yellow
 * warning at 80% and abort the run at 100%.
 */
export interface CostTracker extends Disposable {
  /** Cumulative usage across all turns observed since creation. */
  readonly usage: Usage;
  /** Cumulative cost in micro-USD (1 USD = 1_000_000 µUSD). */
  readonly costMicroUsd: number;
  /**
   * Latest input-token count as a fraction of the model's context window
   * (0 to 1). Provided when `contextWindow` is set in options.
   */
  readonly contextPct: number;
}

export interface CostTrackerOptions {
  /** Pricing for cost calculation. If absent, costs come from the bus tick events. */
  readonly pricing?: ModelPricing;
  /** Total context window of the model — used to compute `contextPct`. */
  readonly contextWindow?: number;
  /** Hard budget cap in micro-USD. */
  readonly budgetMicroUsd?: number;
  /** Fraction of budget at which `onBudgetWarn` fires. Default 0.8. */
  readonly warnAt?: number;
  /** Fired once when running cost crosses warn threshold. */
  readonly onBudgetWarn?: (snapshot: BudgetSnapshot) => void;
  /** Fired once when running cost crosses budget. */
  readonly onBudgetExceeded?: (snapshot: BudgetSnapshot) => void;
}

export interface BudgetSnapshot {
  readonly costMicroUsd: number;
  readonly budgetMicroUsd: number;
  readonly fraction: number;
}

export function createCostTracker(
  bus: EventBus<EngineEventMap>,
  opts: CostTrackerOptions = {},
): CostTracker {
  let usage: Usage = ZERO_USAGE;
  let costMicroUsd = 0;
  let warnFired = false;
  let exceededFired = false;
  const warnAt = opts.warnAt ?? 0.8;

  const sub = bus.on('usage.tick', (e) => {
    usage = e.usage;
    costMicroUsd = e.costMicroUsd;

    if (opts.budgetMicroUsd !== undefined && opts.budgetMicroUsd > 0) {
      const fraction = costMicroUsd / opts.budgetMicroUsd;
      const snapshot: BudgetSnapshot = {
        costMicroUsd,
        budgetMicroUsd: opts.budgetMicroUsd,
        fraction,
      };
      if (!warnFired && fraction >= warnAt && fraction < 1) {
        warnFired = true;
        opts.onBudgetWarn?.(snapshot);
      }
      if (!exceededFired && fraction >= 1) {
        exceededFired = true;
        opts.onBudgetExceeded?.(snapshot);
      }
    }
  });

  return {
    get usage() {
      return usage;
    },
    get costMicroUsd() {
      return costMicroUsd;
    },
    get contextPct() {
      if (!opts.contextWindow || opts.contextWindow <= 0) return 0;
      const tokensInContext =
        usage.inputTokens + usage.cacheReadInputTokens + usage.cacheWriteInputTokens;
      return tokensInContext / opts.contextWindow;
    },
    [Symbol.dispose]() {
      sub.dispose();
    },
  };
}
