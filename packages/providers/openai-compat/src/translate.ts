import type { Message, SystemPrompt, ToolDef } from '@polaris/core';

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
  | { readonly role: 'assistant'; readonly content: string | null }
  | { readonly role: 'system'; readonly content: string };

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
  for (const m of opts.messages) {
    if (m.role === 'user') {
      if (typeof m.content === 'string') {
        messages.push({ role: 'user', content: m.content });
      }
    }
  }
  return { messages };
}
