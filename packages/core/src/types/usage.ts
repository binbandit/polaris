/**
 * Token + cost accounting. Every turn carries this, every Provider must report it.
 *
 * `cacheReadInput` and `cacheWriteInput` are tracked separately because they price
 * differently (Anthropic: 10% read, 125% write).
 */
export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheWriteInputTokens: number;
  /** Reasoning/thinking tokens billed by some models. */
  readonly reasoningTokens: number;
  /** Total of all categories. */
  readonly totalTokens: number;
}

export const ZERO_USAGE: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheWriteInputTokens: 0,
  reasoningTokens: 0,
  totalTokens: 0,
};

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadInputTokens: a.cacheReadInputTokens + b.cacheReadInputTokens,
    cacheWriteInputTokens: a.cacheWriteInputTokens + b.cacheWriteInputTokens,
    reasoningTokens: a.reasoningTokens + b.reasoningTokens,
    totalTokens: a.totalTokens + b.totalTokens,
  };
}

/**
 * Per-million-token rates. Computed cost is in micro-USD (1 USD = 1_000_000 µUSD)
 * to keep arithmetic in integers and avoid float drift.
 */
export interface ModelPricing {
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  readonly cacheReadPerMTok: number;
  readonly cacheWritePerMTok: number;
  readonly reasoningPerMTok?: number;
}

/** Returns cost in micro-USD. */
export function computeCostMicroUsd(usage: Usage, pricing: ModelPricing): number {
  const reason = pricing.reasoningPerMTok ?? pricing.outputPerMTok;
  return Math.round(
    usage.inputTokens * pricing.inputPerMTok +
      usage.outputTokens * pricing.outputPerMTok +
      usage.cacheReadInputTokens * pricing.cacheReadPerMTok +
      usage.cacheWriteInputTokens * pricing.cacheWritePerMTok +
      usage.reasoningTokens * reason,
  );
}

export type StopReason =
  | 'end-turn'
  | 'tool-use'
  | 'max-tokens'
  | 'stop-sequence'
  | 'refusal'
  | 'pause-turn'
  | 'error'
  | 'cancelled';
