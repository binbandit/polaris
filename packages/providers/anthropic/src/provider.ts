import Anthropic from '@anthropic-ai/sdk';
import type {
  ModelInfo,
  NormalizedEvent,
  Provider,
  ProviderCapabilities,
  StreamRequest,
  Usage,
} from '@polaris/core';
import { MessageId, ProviderError, StreamProtocolError, ToolCallId } from '@polaris/core';
import { ANTHROPIC_MODELS } from './models.ts';
import { translateRequest, translateStopReason } from './translate.ts';

/**
 * Provider-specific options for Anthropic. Augments the core ProviderOptions
 * via declaration merging — author writes `providerOptions: { anthropic: {...} }`
 * and gets type completion.
 */
declare module '@polaris/core' {
  interface ProviderOptions {
    readonly anthropic?: AnthropicProviderOptions;
  }
}

export interface AnthropicProviderOptions {
  /** Enable fine-grained tool streaming (beta header). Off by default. */
  readonly fineGrainedToolStreaming?: boolean;
  /** Enable computer use (beta header). Off by default. */
  readonly computerUse?: boolean;
  /** Extra beta headers to enable. */
  readonly betaHeaders?: readonly string[];
  /** Extra metadata to attach to the request. */
  readonly metadata?: { readonly userId?: string };
}

export interface AnthropicProviderConfig {
  readonly apiKey?: string;
  readonly baseURL?: string;
  /** Override model catalog if you want to limit/extend. */
  readonly models?: readonly ModelInfo[];
}

export const ANTHROPIC_CAPABILITIES: ProviderCapabilities = {
  toolUse: true,
  parallelTools: true,
  partialToolStreaming: true,
  reasoning: { kind: 'thinking-blocks' },
  caching: 'explicit',
  computerUse: true,
  visionInput: true,
  audioInput: false,
  schemaDialect: 'json-schema-2020-12',
};

export function createAnthropicProvider(config: AnthropicProviderConfig = {}): Provider {
  const apiKey = config.apiKey ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new ProviderError(
      'ANTHROPIC_NO_KEY',
      'No Anthropic API key. Set ANTHROPIC_API_KEY or pass apiKey.',
      { provider: 'anthropic' },
    );
  }
  const client = new Anthropic({
    apiKey,
    ...(config.baseURL ? { baseURL: config.baseURL } : {}),
  });
  const models = config.models ?? ANTHROPIC_MODELS;

  return {
    id: 'anthropic',
    capabilities: ANTHROPIC_CAPABILITIES,
    async models() {
      return models;
    },
    async *stream(req: StreamRequest, signal?: AbortSignal): AsyncIterable<NormalizedEvent> {
      const { system, messages, tools } = translateRequest({
        system: req.system,
        messages: req.messages,
        tools: req.tools,
      });
      const opts = req.providerOptions?.anthropic ?? {};
      const betas: string[] = [...(opts.betaHeaders ?? [])];
      if (opts.fineGrainedToolStreaming) betas.push('fine-grained-tool-streaming-2025-05-14');
      if (opts.computerUse) betas.push('computer-use-2025-11-24');

      // Build the params. Cast to any at the SDK boundary so we can attach
      // beta headers without fighting library type churn.
      const params: Record<string, unknown> = {
        model: req.model,
        max_tokens: req.maxOutputTokens ?? 4096,
        messages,
      };
      if (system) params.system = system;
      if (tools && tools.length > 0) params.tools = tools;
      if (req.toolChoice) {
        params.tool_choice = translateToolChoice(req.toolChoice);
      }
      if (req.temperature !== undefined) params.temperature = req.temperature;
      if (req.topP !== undefined) params.top_p = req.topP;
      if (req.stopSequences) params.stop_sequences = req.stopSequences;
      if (req.reasoning?.kind === 'budget') {
        params.thinking = { type: 'enabled', budget_tokens: req.reasoning.maxTokens };
      } else if (req.reasoning?.kind === 'enabled') {
        params.thinking = { type: 'enabled' };
      }
      if (opts.metadata) params.metadata = opts.metadata;

      const headers: Record<string, string> = {};
      if (betas.length > 0) headers['anthropic-beta'] = betas.join(',');

      // The SDK exposes both a streaming helper and async iterators. We use
      // the lower-level `messages.stream` to gain the typed event interface.
      // biome-ignore lint/suspicious/noExplicitAny: SDK boundary
      const stream = (client.messages as any).stream(params, {
        signal,
        headers,
      });

      // Track names per content block index → tool call id mapping.
      const toolByIndex = new Map<number, { id: ToolCallId; name: string; jsonBuf: string }>();
      let totalUsage: Usage = {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadInputTokens: 0,
        cacheWriteInputTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
      };

      try {
        for await (const event of stream as AsyncIterable<AnthropicStreamEvent>) {
          switch (event.type) {
            case 'message_start': {
              const msgId = MessageId(event.message?.id ?? 'unknown');
              yield {
                type: 'message-start',
                messageId: msgId,
                model: event.message?.model ?? req.model,
              };
              const u = event.message?.usage;
              if (u) {
                totalUsage = applyUsage(totalUsage, u);
                yield { type: 'usage', usage: totalUsage };
              }
              break;
            }
            case 'content_block_start': {
              if (event.content_block?.type === 'tool_use') {
                const id = ToolCallId(event.content_block.id);
                toolByIndex.set(event.index, { id, name: event.content_block.name, jsonBuf: '' });
                yield { type: 'tool-call-start', id, name: event.content_block.name };
              } else if (event.content_block?.type === 'thinking') {
                // Thinking block opening — deltas will follow.
              }
              break;
            }
            case 'content_block_delta': {
              const d = event.delta;
              if (!d) break;
              if (d.type === 'text_delta') {
                yield { type: 'text-delta', text: d.text };
              } else if (d.type === 'thinking_delta') {
                yield { type: 'thinking-delta', text: d.thinking };
              } else if (d.type === 'signature_delta') {
                yield { type: 'thinking-signature', signature: d.signature };
              } else if (d.type === 'input_json_delta') {
                const t = toolByIndex.get(event.index);
                if (t) {
                  t.jsonBuf += d.partial_json;
                  yield { type: 'tool-call-delta', id: t.id, jsonDelta: d.partial_json };
                }
              }
              break;
            }
            case 'content_block_stop': {
              const t = toolByIndex.get(event.index);
              if (t) {
                let parsed: unknown = {};
                try {
                  parsed = t.jsonBuf ? JSON.parse(t.jsonBuf) : {};
                } catch (e) {
                  throw new StreamProtocolError(
                    `Anthropic returned malformed tool-use JSON for ${t.name}: ${(e as Error).message}`,
                    { provider: 'anthropic', raw: t.jsonBuf },
                  );
                }
                yield { type: 'tool-call-end', id: t.id, input: parsed };
                toolByIndex.delete(event.index);
              }
              break;
            }
            case 'message_delta': {
              if (event.usage) {
                totalUsage = applyUsage(totalUsage, event.usage);
                yield { type: 'usage', usage: totalUsage };
              }
              if (event.delta?.stop_reason) {
                yield {
                  type: 'message-end',
                  usage: totalUsage,
                  stopReason: translateStopReason(event.delta.stop_reason),
                };
              }
              break;
            }
            case 'message_stop':
              break;
            default:
              // Unknown event — preserve as raw for the session log.
              yield { type: 'provider-raw', provider: 'anthropic', payload: event };
          }
        }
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
        throw new ProviderError('STREAM_FAILED', err.message, { provider: 'anthropic', cause: e });
      }
    },
  };
}

interface AnthropicUsageRaw {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  reasoning_tokens?: number;
}

function applyUsage(prev: Usage, u: AnthropicUsageRaw): Usage {
  const next: Usage = {
    inputTokens: u.input_tokens ?? prev.inputTokens,
    outputTokens: u.output_tokens ?? prev.outputTokens,
    cacheWriteInputTokens: u.cache_creation_input_tokens ?? prev.cacheWriteInputTokens,
    cacheReadInputTokens: u.cache_read_input_tokens ?? prev.cacheReadInputTokens,
    reasoningTokens: u.reasoning_tokens ?? prev.reasoningTokens,
    totalTokens: 0,
  };
  return {
    ...next,
    totalTokens:
      next.inputTokens +
      next.outputTokens +
      next.cacheReadInputTokens +
      next.cacheWriteInputTokens +
      next.reasoningTokens,
  };
}

function translateToolChoice(c: NonNullable<StreamRequest['toolChoice']>): unknown {
  switch (c.type) {
    case 'auto':
      return { type: 'auto' };
    case 'required':
      return { type: 'any' };
    case 'none':
      return { type: 'none' };
    case 'tool':
      return { type: 'tool', name: c.name };
  }
}

interface AnthropicStreamEvent {
  type: string;
  index: number;
  message?: { id?: string; model?: string; usage?: AnthropicUsageRaw };
  content_block?: { type: string; id: string; name: string; input?: unknown };
  delta?: {
    type: string;
    text: string;
    thinking: string;
    signature: string;
    partial_json: string;
    stop_reason?: string;
  };
  usage?: AnthropicUsageRaw;
}
