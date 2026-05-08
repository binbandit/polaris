import type { NormalizedEvent, Usage } from '@polaris/core';
import { MessageId, ToolCallId } from '@polaris/core';
import { translateStopReason } from './translate.ts';

/**
 * Chat Completions stream chunk shape — what every OpenAI-compatible
 * backend emits over SSE. Subset of the official type; we only encode
 * the fields the translator reads.
 */
export interface ChatStreamChunk {
  readonly id?: string;
  readonly model?: string;
  readonly choices: ReadonlyArray<{
    readonly index: number;
    readonly delta?: {
      readonly content?: string | null;
      readonly tool_calls?: ReadonlyArray<{
        readonly index: number;
        readonly id?: string;
        readonly type?: 'function';
        readonly function?: { readonly name?: string; readonly arguments?: string };
      }>;
    };
    readonly finish_reason?: string | null;
  }>;
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
    readonly total_tokens?: number;
    readonly prompt_tokens_details?: { readonly cached_tokens?: number };
  };
}

/**
 * Translate Chat Completions stream chunks → NormalizedEvents. Pure with
 * respect to the input iterable — tests drive it with synthetic chunks.
 */
export async function* translateEvents(
  chunks: AsyncIterable<ChatStreamChunk>,
  fallbackModel: string,
): AsyncIterable<NormalizedEvent> {
  let started = false;
  let totalUsage: Usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheWriteInputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
  };

  for await (const chunk of chunks) {
    if (!started) {
      started = true;
      yield {
        type: 'message-start',
        messageId: MessageId(chunk.id ?? 'unknown'),
        model: chunk.model ?? fallbackModel,
      };
    }

    const choice = chunk.choices[0];
    if (choice?.delta?.content) {
      yield { type: 'text-delta', text: choice.delta.content };
    }

    if (chunk.usage) {
      totalUsage = applyUsage(chunk.usage);
    }

    if (choice?.finish_reason) {
      if (chunk.usage) yield { type: 'usage', usage: totalUsage };
      yield {
        type: 'message-end',
        usage: totalUsage,
        stopReason: translateStopReason(choice.finish_reason),
      };
    }
  }
}

function applyUsage(u: NonNullable<ChatStreamChunk['usage']>): Usage {
  const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
  const inp = u.prompt_tokens ?? 0;
  const out = u.completion_tokens ?? 0;
  return {
    inputTokens: inp - cached,
    outputTokens: out,
    cacheReadInputTokens: cached,
    cacheWriteInputTokens: 0,
    reasoningTokens: 0,
    totalTokens: u.total_tokens ?? inp + out,
  };
}

// Re-export for the (also-needed) ToolCallId type so callers don't have to
// import twice when assembling responses.
void ToolCallId;
