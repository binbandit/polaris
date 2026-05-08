import type { ContentPart, Message, SystemPrompt, ToolDef } from '@polaris/core';

/**
 * Translate Polaris messages → Chat Completions request params.
 * The lowest-common-denominator shape every OpenAI-compatible backend
 * accepts: Ollama, OpenRouter, Groq, LM Studio, vLLM, llama.cpp.
 */
export interface ChatRequest {
  readonly messages: ReadonlyArray<ChatMessage>;
  readonly tools?: ReadonlyArray<ChatTool>;
}

export type ChatMessage =
  | { readonly role: 'user'; readonly content: string }
  | { readonly role: 'system'; readonly content: string }
  | {
      readonly role: 'assistant';
      readonly content: string | null;
      readonly tool_calls?: ReadonlyArray<ChatToolCall>;
    }
  | { readonly role: 'tool'; readonly content: string; readonly tool_call_id: string };

export interface ChatToolCall {
  readonly id: string;
  readonly type: 'function';
  readonly function: { readonly name: string; readonly arguments: string };
}

export interface ChatTool {
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly description?: string;
    readonly parameters: Record<string, unknown>;
  };
}

export function translateRequest(opts: {
  system?: SystemPrompt;
  messages: readonly Message[];
  tools?: readonly ToolDef[];
}): ChatRequest {
  const messages: ChatMessage[] = [];
  if (opts.system) {
    messages.push({ role: 'system', content: opts.system.text });
  }
  for (const m of opts.messages) {
    if (m.role === 'user') {
      if (typeof m.content === 'string') {
        messages.push({ role: 'user', content: m.content });
      } else {
        translateUserParts(m.content, messages);
      }
    } else {
      messages.push(translateAssistant(m.content));
    }
  }
  const tools: ChatTool[] | undefined = opts.tools?.map((t) => ({
    type: 'function' as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));
  return tools ? { messages, tools } : { messages };
}

function translateUserParts(parts: ReadonlyArray<ContentPart>, out: ChatMessage[]): void {
  // Tool-result parts become standalone tool-role messages. Pure text/image
  // parts coalesce into one user message; image parts get dropped here
  // because Chat Completions image support varies by backend (covered in
  // a future cycle if a behavior demands it).
  const textChunks: string[] = [];
  const flushText = () => {
    if (textChunks.length === 0) return;
    out.push({ role: 'user', content: textChunks.join('') });
    textChunks.length = 0;
  };
  for (const p of parts) {
    if (p.type === 'tool-result') {
      flushText();
      out.push({
        role: 'tool',
        content: stringifyToolResult(p.output),
        tool_call_id: p.toolCallId,
      });
    } else if (p.type === 'text') {
      textChunks.push(p.text);
    }
  }
  flushText();
}

export function translateStopReason(
  reason: string | null | undefined,
): import('@polaris/core').StopReason {
  switch (reason) {
    case 'stop':
      return 'end-turn';
    case 'length':
      return 'max-tokens';
    case 'tool_calls':
    case 'function_call':
      return 'tool-use';
    case 'content_filter':
      return 'refusal';
    default:
      return 'end-turn';
  }
}

function stringifyToolResult(output: import('@polaris/core').ToolResultOutput): string {
  if (typeof output === 'string') return output;
  return output
    .filter((p) => p.type === 'text')
    .map((p) => (p as { text: string }).text)
    .join('');
}

function translateAssistant(parts: ReadonlyArray<ContentPart>): ChatMessage {
  // Concatenate text parts; collect tool-use parts into tool_calls.
  const textChunks: string[] = [];
  const toolCalls: ChatToolCall[] = [];
  for (const p of parts) {
    if (p.type === 'text') {
      textChunks.push(p.text);
    } else if (p.type === 'tool-use') {
      toolCalls.push({
        id: p.id,
        type: 'function',
        function: {
          name: p.name,
          arguments: typeof p.input === 'string' ? p.input : JSON.stringify(p.input ?? {}),
        },
      });
    }
    // thinking parts have no Chat Completions equivalent; dropped.
  }
  const content = textChunks.length > 0 ? textChunks.join('') : null;
  return toolCalls.length > 0
    ? { role: 'assistant', content, tool_calls: toolCalls }
    : { role: 'assistant', content };
}
