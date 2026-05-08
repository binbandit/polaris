import OpenAI from 'openai';
import type {
  ModelInfo,
  NormalizedEvent,
  Provider,
  ProviderCapabilities,
  StreamRequest,
  Usage,
} from '@polaris/core';
import { MessageId, ProviderError, ToolCallId } from '@polaris/core';
import { translateRequest, translateStopReason } from './translate.ts';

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
 *
 * `opts.dotMap` carries the sanitized→original tool-name map produced by
 * translateRequest, so a `tool_calls[i].function.name` echoed by the
 * backend resolves to the registry entry the agent loop expects.
 */
export interface TranslateEventsOptions {
  readonly dotMap?: ReadonlyMap<string, string>;
}

export async function* translateEvents(
  chunks: AsyncIterable<ChatStreamChunk>,
  fallbackModel: string,
  opts: TranslateEventsOptions = {},
): AsyncIterable<NormalizedEvent> {
  const dotMap = opts.dotMap ?? new Map<string, string>();
  let started = false;
  let totalUsage: Usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheWriteInputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
  };
  // Tool calls arrive in slices indexed by `tool_calls[i].index`. We
  // accumulate name + args until finish_reason fires, then emit the
  // tool-call-end with the parsed arguments.
  const toolBuffers = new Map<number, { id: string; name: string; args: string }>();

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

    if (choice?.delta?.tool_calls) {
      for (const tc of choice.delta.tool_calls) {
        let buf = toolBuffers.get(tc.index);
        if (!buf) {
          const sanitizedName = tc.function?.name ?? '';
          // Map back to the original Polaris tool name if we sanitized it
          // on the way out.
          const originalName = dotMap.get(sanitizedName) ?? sanitizedName;
          buf = { id: tc.id ?? '', name: originalName, args: '' };
          toolBuffers.set(tc.index, buf);
          if (buf.id && buf.name) {
            yield { type: 'tool-call-start', id: ToolCallId(buf.id), name: buf.name };
          }
        } else {
          // Late id/name slices — some backends split them across chunks.
          if (tc.id && !buf.id) buf.id = tc.id;
          if (tc.function?.name && !buf.name) {
            buf.name = dotMap.get(tc.function.name) ?? tc.function.name;
          }
        }
        const argDelta = tc.function?.arguments;
        if (argDelta) {
          buf.args += argDelta;
          if (buf.id) {
            yield { type: 'tool-call-delta', id: ToolCallId(buf.id), jsonDelta: argDelta };
          }
        }
      }
    }

    if (chunk.usage) {
      totalUsage = applyUsage(chunk.usage);
    }

    if (choice?.finish_reason) {
      // Flush every buffered tool call as tool-call-end.
      for (const buf of toolBuffers.values()) {
        if (!buf.id) continue;
        let parsed: unknown = {};
        if (buf.args) {
          try {
            parsed = JSON.parse(buf.args);
          } catch {
            parsed = {};
          }
        }
        yield { type: 'tool-call-end', id: ToolCallId(buf.id), input: parsed };
      }
      toolBuffers.clear();

      if (chunk.usage) yield { type: 'usage', usage: totalUsage };
      yield {
        type: 'message-end',
        usage: totalUsage,
        stopReason: translateStopReason(choice.finish_reason),
      };
    }
  }
}

/**
 * Generic OpenAI-compatible provider — works with any backend that speaks
 * Chat Completions over an OpenAI-compatible HTTP API. The presets in
 * presets.ts are thin wrappers around this with sensible defaults.
 */
export interface OpenAiCompatConfig {
  /** Provider id surfaced in events. */
  readonly id: string;
  /** Base URL of the OpenAI-compatible endpoint. Required. */
  readonly baseURL: string;
  /** API key. Some local backends (Ollama, LM Studio) ignore it. */
  readonly apiKey?: string;
  /** Model catalog. Caller-provided since these vary wildly per backend. */
  readonly models: readonly ModelInfo[];
  /** Capability declaration. Override per backend; defaults to a minimal set. */
  readonly capabilities?: ProviderCapabilities;
  /** Extra HTTP headers (e.g. OpenRouter's HTTP-Referer). */
  readonly headers?: Readonly<Record<string, string>>;
}

export const DEFAULT_OPENAI_COMPAT_CAPABILITIES: ProviderCapabilities = {
  toolUse: true,
  parallelTools: true,
  partialToolStreaming: true,
  reasoning: { kind: 'none' },
  caching: 'none',
  computerUse: false,
  visionInput: false,
  audioInput: false,
  schemaDialect: 'json-schema-2020-12',
};

export function createOpenAiCompatProvider(config: OpenAiCompatConfig): Provider {
  if (!config.baseURL) {
    throw new ProviderError(
      'OPENAI_COMPAT_NO_BASEURL',
      `Provider '${config.id}' requires a baseURL.`,
      { provider: config.id },
    );
  }
  // Most local backends accept any non-empty string; pass a placeholder
  // when the caller didn't set one so the SDK's auth header wiring is happy.
  const client = new OpenAI({
    apiKey: config.apiKey ?? 'no-key',
    baseURL: config.baseURL,
    ...(config.headers ? { defaultHeaders: config.headers } : {}),
  });

  return {
    id: config.id,
    capabilities: config.capabilities ?? DEFAULT_OPENAI_COMPAT_CAPABILITIES,
    async models() {
      return config.models;
    },
    async *stream(req: StreamRequest, signal?: AbortSignal): AsyncIterable<NormalizedEvent> {
      const t = translateRequest({
        system: req.system,
        messages: req.messages,
        tools: req.tools,
      });

      const params: Record<string, unknown> = {
        model: req.model,
        messages: t.messages,
        stream: true,
        stream_options: { include_usage: true },
      };
      if (t.tools && t.tools.length > 0) params.tools = t.tools;
      if (req.maxOutputTokens) params.max_tokens = req.maxOutputTokens;
      if (req.temperature !== undefined) params.temperature = req.temperature;
      if (req.topP !== undefined) params.top_p = req.topP;
      if (req.stopSequences) params.stop = req.stopSequences;

      try {
        // biome-ignore lint/suspicious/noExplicitAny: SDK boundary
        const stream = await (client.chat.completions as any).create(params, { signal });
        yield* translateEvents(stream as AsyncIterable<ChatStreamChunk>, req.model, {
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
        yield {
          type: 'error',
          error: { code: 'STREAM_FAILED', message: err.message, retryable: true },
        };
        throw new ProviderError('STREAM_FAILED', err.message, { provider: config.id, cause: e });
      }
    },
  };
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

