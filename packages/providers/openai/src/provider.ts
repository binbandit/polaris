import OpenAI from 'openai';
import type {
  Provider,
  ProviderCapabilities,
  ModelInfo,
  StreamRequest,
  NormalizedEvent,
  Usage,
} from '@polaris/core';
import { ToolCallId, MessageId, ProviderError } from '@polaris/core';
import { OPENAI_MODELS } from './models.ts';
import { translateRequest, translateStopReason, translateToolChoice } from './translate.ts';

/**
 * Provider-specific options for OpenAI. Augments core via declaration merging.
 */
declare module '@polaris/core' {
  interface ProviderOptions {
    readonly openai?: OpenAiProviderOptions;
  }
}

export interface OpenAiProviderOptions {
  /** Server-stored response state. Defaults to false (we manage history client-side). */
  readonly store?: boolean;
  /** Pass through previous_response_id for chained turns. */
  readonly previousResponseId?: string;
  /** Reasoning summary visibility. */
  readonly reasoningSummary?: 'auto' | 'concise' | 'detailed' | 'none';
  /** Service tier (priority/scale) — passes through if set. */
  readonly serviceTier?: 'auto' | 'default' | 'flex' | 'scale';
  /** Extra metadata. */
  readonly metadata?: Record<string, string>;
}

export interface OpenAiProviderConfig {
  readonly apiKey?: string;
  readonly baseURL?: string;
  readonly organization?: string;
  /** Override model catalog. */
  readonly models?: readonly ModelInfo[];
}

export const OPENAI_CAPABILITIES: ProviderCapabilities = {
  toolUse: true,
  parallelTools: true,
  partialToolStreaming: true,
  reasoning: { kind: 'effort', levels: ['minimal', 'low', 'medium', 'high'] },
  caching: 'automatic',
  computerUse: false,
  visionInput: true,
  audioInput: false,
  schemaDialect: 'json-schema-2020-12',
};

export function createOpenAiProvider(config: OpenAiProviderConfig = {}): Provider {
  const apiKey = config.apiKey ?? process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new ProviderError(
      'OPENAI_NO_KEY',
      'No OpenAI API key. Set OPENAI_API_KEY or pass apiKey.',
      { provider: 'openai' },
    );
  }
  const client = new OpenAI({
    apiKey,
    ...(config.baseURL ? { baseURL: config.baseURL } : {}),
    ...(config.organization ? { organization: config.organization } : {}),
  });
  const models = config.models ?? OPENAI_MODELS;

  return {
    id: 'openai',
    capabilities: OPENAI_CAPABILITIES,
    async models() {
      return models;
    },
    async *stream(req: StreamRequest, signal?: AbortSignal): AsyncIterable<NormalizedEvent> {
      const t = translateRequest({
        system: req.system,
        messages: req.messages,
        tools: req.tools,
      });
      const opts = req.providerOptions?.openai ?? {};

      const params: Record<string, unknown> = {
        model: req.model,
        input: t.input,
        stream: true,
        store: opts.store ?? false,
      };
      if (t.instructions) params.instructions = t.instructions;
      if (t.tools && t.tools.length > 0) params.tools = t.tools;
      if (req.toolChoice) params.tool_choice = translateToolChoice(req.toolChoice);
      if (req.maxOutputTokens) params.max_output_tokens = req.maxOutputTokens;
      if (req.temperature !== undefined) params.temperature = req.temperature;
      if (req.topP !== undefined) params.top_p = req.topP;
      if (req.reasoning?.kind === 'effort') {
        params.reasoning = {
          effort: req.reasoning.level,
          ...(opts.reasoningSummary ? { summary: opts.reasoningSummary } : {}),
        };
      }
      if (opts.previousResponseId) params.previous_response_id = opts.previousResponseId;
      if (opts.serviceTier) params.service_tier = opts.serviceTier;
      if (opts.metadata) params.metadata = opts.metadata;

      try {
        // biome-ignore lint/suspicious/noExplicitAny: SDK boundary
        const stream = await (client as any).responses.create(params, { signal });
        yield* translateEvents(stream as AsyncIterable<OpenAiStreamEvent>, req.model, {
          dotMap: t.dotMap,
        });
      } catch (e) {
        if (signal?.aborted) {
          yield {
            type: 'error',
            error: { code: 'CANCELLED', message: 'cancelled', retryable: false },
          };
          return;
        }
        const err = e as Error;
        yield { type: 'error', error: { code: 'STREAM_FAILED', message: err.message, retryable: true } };
        throw new ProviderError('STREAM_FAILED', err.message, { provider: 'openai', cause: e });
      }
    },
  };
}

/**
 * Translate OpenAI Responses stream events to NormalizedEvents. Pure with
 * respect to the input iterable — no I/O, no SDK calls — so tests can
 * exercise the mapping directly with a synthetic event sequence.
 *
 * `opts.dotMap` carries the sanitized→original tool-name map produced by
 * translateRequest, so a function_call coming back from OpenAI (which
 * echoes the sanitized name like `fs_read`) resolves to the registry
 * entry the agent loop expects (`fs.read`).
 */
export interface TranslateEventsOptions {
  readonly dotMap?: ReadonlyMap<string, string>;
}

export async function* translateEvents(
  events: AsyncIterable<OpenAiStreamEvent>,
  fallbackModel: string,
  opts: TranslateEventsOptions = {},
): AsyncIterable<NormalizedEvent> {
  const dotMap = opts.dotMap ?? new Map<string, string>();
  const toolByItemIndex = new Map<number, { id: ToolCallId; name: string }>();
  let totalUsage: Usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheWriteInputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
  };

  for await (const event of events) {
    const t = event.type;
    if (t === 'response.created') {
      yield {
        type: 'message-start',
        messageId: MessageId(event.response?.id ?? 'unknown'),
        model: event.response?.model ?? fallbackModel,
      };
      continue;
    }
    if (t === 'response.output_item.added' && event.item?.type === 'function_call') {
      const item = event.item as { call_id: string; name: string };
      const id = ToolCallId(item.call_id);
      // Map the sanitized OpenAI name back to the original Polaris tool name.
      const originalName = dotMap.get(item.name) ?? item.name;
      toolByItemIndex.set(event.output_index ?? -1, { id, name: originalName });
      yield { type: 'tool-call-start', id, name: originalName };
      continue;
    }
    if (t === 'response.output_text.delta') {
      yield { type: 'text-delta', text: event.delta ?? '' };
      continue;
    }
    if (t === 'response.reasoning_summary_text.delta' || t === 'response.reasoning_text.delta') {
      yield { type: 'thinking-delta', text: event.delta ?? '' };
      continue;
    }
    if (t === 'response.function_call_arguments.delta') {
      const idx = event.output_index ?? -1;
      const cur = toolByItemIndex.get(idx);
      if (cur) yield { type: 'tool-call-delta', id: cur.id, jsonDelta: event.delta ?? '' };
      continue;
    }
    if (t === 'response.function_call_arguments.done') {
      const idx = event.output_index ?? -1;
      const cur = toolByItemIndex.get(idx);
      if (cur) {
        let parsed: unknown = {};
        const argsStr = event.arguments ?? '';
        if (argsStr) {
          try {
            parsed = JSON.parse(argsStr);
          } catch {
            parsed = {};
          }
        }
        yield { type: 'tool-call-end', id: cur.id, input: parsed };
      }
      continue;
    }
    if (t === 'response.completed') {
      const u = event.response?.usage;
      if (u) {
        totalUsage = applyUsage(u);
        yield { type: 'usage', usage: totalUsage };
      }
      yield {
        type: 'message-end',
        usage: totalUsage,
        stopReason: deriveStopReason(event.response),
      };
      continue;
    }
    if (t === 'response.failed' || t === 'response.error') {
      const msg = event.error?.message ?? event.response?.error?.message ?? 'stream failed';
      yield { type: 'error', error: { code: 'STREAM_FAILED', message: msg, retryable: true } };
      continue;
    }
    yield { type: 'provider-raw', provider: 'openai', payload: event };
  }
}

interface OpenAiUsageRaw {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  input_tokens_details?: { cached_tokens?: number };
  output_tokens_details?: { reasoning_tokens?: number };
}

function applyUsage(u: OpenAiUsageRaw): Usage {
  const cacheRead = u.input_tokens_details?.cached_tokens ?? 0;
  const reasoning = u.output_tokens_details?.reasoning_tokens ?? 0;
  const inp = u.input_tokens ?? 0;
  const out = u.output_tokens ?? 0;
  return {
    inputTokens: inp - cacheRead,
    outputTokens: out,
    cacheReadInputTokens: cacheRead,
    cacheWriteInputTokens: 0, // OpenAI's cache is automatic — no separate write category
    reasoningTokens: reasoning,
    totalTokens: u.total_tokens ?? inp + out,
  };
}

function deriveStopReason(response: OpenAiStreamEvent['response']): import('@polaris/core').StopReason {
  // The Responses API exposes `status` (completed | incomplete | failed) and
  // (when incomplete) `incomplete_details.reason`.
  if (!response) return 'end-turn';
  if (response.status === 'incomplete') {
    return translateStopReason(response.incomplete_details?.reason);
  }
  if (response.status === 'failed') return 'error';
  // If output ends with a function_call, the agent loop knows there's more
  // to do. Otherwise it's a clean end.
  const last = response.output?.[response.output.length - 1];
  if (last?.type === 'function_call') return 'tool-use';
  return translateStopReason(response.status);
}

interface OpenAiStreamEvent {
  type: string;
  response?: {
    id?: string;
    model?: string;
    status?: string;
    incomplete_details?: { reason?: string };
    error?: { message?: string };
    usage?: OpenAiUsageRaw;
    output?: Array<{ type: string }>;
  };
  item?: { type: string; call_id?: string; name?: string };
  output_index?: number;
  content_index?: number;
  delta?: string;
  arguments?: string;
  error?: { message?: string };
}
