import type { ModelInfo } from '@polaris/core';

/**
 * Anthropic model catalog. Pricing in USD per 1M tokens; we convert to
 * micro-USD per token internally so cost arithmetic stays integer.
 *
 * Pricing source: platform.claude.com/docs as of May 2026.
 */
export const ANTHROPIC_MODELS: readonly ModelInfo[] = [
  {
    id: 'claude-opus-4-7',
    displayName: 'Claude Opus 4.7',
    contextWindow: 200_000,
    maxOutputTokens: 32_000,
    pricing: {
      // USD per million → µUSD per token = price.
      inputPerMTok: 5,
      outputPerMTok: 25,
      cacheReadPerMTok: 0.5,
      cacheWritePerMTok: 6.25,
    },
    capabilities: {
      toolUse: true,
      parallelTools: true,
      partialToolStreaming: true,
      visionInput: true,
      caching: 'explicit',
      reasoning: { kind: 'thinking-blocks' },
      schemaDialect: 'json-schema-2020-12',
    },
    knowledgeCutoff: '2026-03',
  },
  {
    id: 'claude-sonnet-4-6',
    displayName: 'Claude Sonnet 4.6',
    contextWindow: 200_000,
    maxOutputTokens: 16_000,
    pricing: {
      inputPerMTok: 3,
      outputPerMTok: 15,
      cacheReadPerMTok: 0.3,
      cacheWritePerMTok: 3.75,
    },
    capabilities: {
      toolUse: true,
      parallelTools: true,
      partialToolStreaming: true,
      visionInput: true,
      caching: 'explicit',
      reasoning: { kind: 'thinking-blocks' },
      schemaDialect: 'json-schema-2020-12',
    },
  },
  {
    id: 'claude-haiku-4-5',
    displayName: 'Claude Haiku 4.5',
    contextWindow: 200_000,
    maxOutputTokens: 8_000,
    pricing: {
      inputPerMTok: 1,
      outputPerMTok: 5,
      cacheReadPerMTok: 0.1,
      cacheWritePerMTok: 1.25,
    },
    capabilities: {
      toolUse: true,
      parallelTools: true,
      partialToolStreaming: false,
      visionInput: true,
      caching: 'explicit',
      reasoning: { kind: 'none' },
      schemaDialect: 'json-schema-2020-12',
    },
  },
];

export const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-4-6';

export function findAnthropicModel(id: string): ModelInfo | undefined {
  return ANTHROPIC_MODELS.find((m) => m.id === id);
}
