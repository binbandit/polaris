import type { ContentPart, Message, SystemPrompt, ToolDef } from '@polaris/core';
import { canonicalizeToolSchema } from '@polaris/core';

/**
 * Translate Polaris canonical Messages to Anthropic Messages API shape.
 * Returns the system prompt separately because Anthropic puts it at top level.
 */
export interface AnthropicRequest {
  readonly system: AnthropicSystemBlock[] | undefined;
  readonly messages: AnthropicMessage[];
  readonly tools: AnthropicTool[] | undefined;
}

export interface AnthropicSystemBlock {
  type: 'text';
  text: string;
  cache_control?: { type: 'ephemeral'; ttl?: '5m' | '1h' };
}

export interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: AnthropicBlock[];
}

export type AnthropicBlock =
  | { type: 'text'; text: string; cache_control?: { type: 'ephemeral'; ttl?: '5m' | '1h' } }
  | { type: 'thinking'; thinking: string; signature?: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | {
      type: 'tool_result';
      tool_use_id: string;
      content: string | Array<{ type: 'text'; text: string }>;
      is_error?: boolean;
    }
  | {
      type: 'image';
      source: { type: 'base64'; media_type: string; data: string } | { type: 'url'; url: string };
    };

export interface AnthropicTool {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
}

export function translateRequest(opts: {
  system?: SystemPrompt;
  messages: readonly Message[];
  tools?: readonly ToolDef[];
}): AnthropicRequest {
  const system: AnthropicSystemBlock[] | undefined = opts.system
    ? [
        {
          type: 'text',
          text: opts.system.text,
          ...(opts.system.cache
            ? { cache_control: { type: 'ephemeral', ttl: opts.system.cache.ttl } }
            : {}),
        },
      ]
    : undefined;

  const messages: AnthropicMessage[] = opts.messages.map(translateMessage);
  const tools: AnthropicTool[] | undefined = opts.tools?.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: canonicalizeToolSchema(t.inputSchema),
  }));

  return { system, messages, tools };
}

function translateMessage(m: Message): AnthropicMessage {
  if (m.role === 'user') {
    if (typeof m.content === 'string') {
      return { role: 'user', content: [{ type: 'text', text: m.content }] };
    }
    return { role: 'user', content: m.content.map(translatePart) };
  }
  return { role: 'assistant', content: m.content.map(translatePart) };
}

function translatePart(p: ContentPart): AnthropicBlock {
  switch (p.type) {
    case 'text':
      return {
        type: 'text',
        text: p.text,
        ...(p.cache ? { cache_control: { type: 'ephemeral', ttl: p.cache.ttl } } : {}),
      };
    case 'thinking':
      return { type: 'thinking', thinking: p.text, signature: p.signature };
    case 'tool-use':
      return { type: 'tool_use', id: p.id, name: p.name, input: p.input };
    case 'tool-result':
      return {
        type: 'tool_result',
        tool_use_id: p.toolCallId,
        content:
          typeof p.output === 'string'
            ? p.output
            : p.output.map((c) =>
                c.type === 'text'
                  ? { type: 'text', text: c.text }
                  : { type: 'text', text: '[non-text content omitted]' },
              ),
        is_error: p.isError,
      };
    case 'image':
      return {
        type: 'image',
        source:
          p.source.kind === 'base64'
            ? { type: 'base64', media_type: p.mediaType, data: p.source.data }
            : { type: 'url', url: p.source.url },
      };
  }
}

/** Map Anthropic stop_reason to our enum. */
export function translateStopReason(
  reason: string | null | undefined,
): import('@polaris/core').StopReason {
  switch (reason) {
    case 'end_turn':
      return 'end-turn';
    case 'tool_use':
      return 'tool-use';
    case 'max_tokens':
      return 'max-tokens';
    case 'stop_sequence':
      return 'stop-sequence';
    case 'pause_turn':
      return 'pause-turn';
    case 'refusal':
      return 'refusal';
    default:
      return 'end-turn';
  }
}
