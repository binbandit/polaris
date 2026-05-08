import type { ModelInfo } from '@polaris/core';

/**
 * OpenAI model catalog as of May 2026.
 *
 * Pricing source: platform.openai.com/docs/guides/migrate-to-responses
 * (USD per million tokens).
 *
 * Notes:
 *   - All listed models support the Responses API. Chat Completions still
 *     works for back-compat but loses features each release; we don't
 *     expose it.
 *   - Reasoning is exposed via the `effort` knob: minimal | low | medium | high.
 */
export const OPENAI_MODELS: readonly ModelInfo[] = [
  {
    id: 'gpt-5.5',
    displayName: 'GPT-5.5',
    contextWindow: 1_000_000,
    maxOutputTokens: 64_000,
    pricing: {
      inputPerMTok: 5,
      outputPerMTok: 30,
      cacheReadPerMTok: 2.5,
      cacheWritePerMTok: 5,
      reasoningPerMTok: 30,
    },
    capabilities: {
      toolUse: true,
      parallelTools: true,
      partialToolStreaming: true,
      visionInput: true,
      caching: 'automatic',
      reasoning: { kind: 'effort', levels: ['minimal', 'low', 'medium', 'high'] },
      schemaDialect: 'json-schema-2020-12',
    },
  },
  {
    id: 'gpt-5.5-pro',
    displayName: 'GPT-5.5 Pro',
    contextWindow: 1_000_000,
    maxOutputTokens: 64_000,
    pricing: {
      inputPerMTok: 30,
      outputPerMTok: 180,
      cacheReadPerMTok: 15,
      cacheWritePerMTok: 30,
      reasoningPerMTok: 180,
    },
    capabilities: {
      toolUse: true,
      parallelTools: true,
      partialToolStreaming: true,
      visionInput: true,
      caching: 'automatic',
      reasoning: { kind: 'effort', levels: ['minimal', 'low', 'medium', 'high'] },
      schemaDialect: 'json-schema-2020-12',
    },
  },
  {
    id: 'gpt-5.2',
    displayName: 'GPT-5.2',
    contextWindow: 400_000,
    maxOutputTokens: 32_000,
    pricing: {
      inputPerMTok: 2.5,
      outputPerMTok: 15,
      cacheReadPerMTok: 1.25,
      cacheWritePerMTok: 2.5,
      reasoningPerMTok: 15,
    },
    capabilities: {
      toolUse: true,
      parallelTools: true,
      partialToolStreaming: true,
      visionInput: true,
      caching: 'automatic',
      reasoning: { kind: 'effort', levels: ['minimal', 'low', 'medium', 'high'] },
      schemaDialect: 'json-schema-2020-12',
    },
  },
];

export const DEFAULT_OPENAI_MODEL = 'gpt-5.5';

export function findOpenAiModel(id: string): ModelInfo | undefined {
  return OPENAI_MODELS.find((m) => m.id === id);
}
