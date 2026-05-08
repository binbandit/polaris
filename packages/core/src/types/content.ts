import type { ToolCallId } from './ids.ts';

/**
 * Content parts. Provider-agnostic. We translate to/from each provider's
 * native shape at the edge.
 *
 * Order matters for assistant content: providers like Anthropic interleave
 * text and tool-use blocks within a single message.
 */
export type ContentPart = TextPart | ThinkingPart | ToolUsePart | ToolResultPart | ImagePart;

export interface TextPart {
  readonly type: 'text';
  readonly text: string;
  /** Cache breakpoint hint (Anthropic-style). Other providers ignore. */
  readonly cache?: CacheControl;
}

export interface ThinkingPart {
  readonly type: 'thinking';
  readonly text: string;
  /** Anthropic redacted-thinking signature; opaque, must round-trip verbatim. */
  readonly signature?: string;
}

export interface ToolUsePart {
  readonly type: 'tool-use';
  readonly id: ToolCallId;
  readonly name: string;
  readonly input: unknown;
}

export interface ToolResultPart {
  readonly type: 'tool-result';
  readonly toolCallId: ToolCallId;
  readonly output: ToolResultOutput;
  readonly isError?: boolean;
}

export type ToolResultOutput = string | ReadonlyArray<TextPart | ImagePart>;

export interface ImagePart {
  readonly type: 'image';
  readonly mediaType: string;
  readonly source: ImageSource;
}

export type ImageSource =
  | { readonly kind: 'base64'; readonly data: string }
  | { readonly kind: 'url'; readonly url: string };

export interface CacheControl {
  readonly type: 'ephemeral';
  readonly ttl?: '5m' | '1h';
}

/**
 * Message — the unit a provider receives.
 *
 * The `content` field on `user` accepts a string for ergonomics; assistants
 * always use the structured form because they often interleave text + tool-use.
 */
export type Message = UserMessage | AssistantMessage;

export interface UserMessage {
  readonly role: 'user';
  readonly content: string | ReadonlyArray<TextPart | ImagePart | ToolResultPart>;
}

export interface AssistantMessage {
  readonly role: 'assistant';
  readonly content: ReadonlyArray<TextPart | ThinkingPart | ToolUsePart>;
}

/**
 * System prompt is rendered separately from the message list because providers
 * disagree about where it lives (Anthropic: top-level `system`, OpenAI: a
 * `system` message, Google: `systemInstruction`).
 */
export interface SystemPrompt {
  readonly text: string;
  readonly cache?: CacheControl;
}
