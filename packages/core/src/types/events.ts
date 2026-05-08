import type { MessageId, ToolCallId } from './ids.ts';
import type { StopReason, Usage } from './usage.ts';

/**
 * Provider-agnostic stream events. Every Provider implementation translates
 * its native wire format into this shape; the agent loop consumes only this.
 *
 * Designed to be a strict superset of what every provider emits — features
 * a particular provider lacks (e.g. partial tool args, thinking deltas) are
 * simply never observed.
 */
export type NormalizedEvent =
  | MessageStartEvent
  | TextDeltaEvent
  | ThinkingDeltaEvent
  | ThinkingSignatureEvent
  | ToolCallStartEvent
  | ToolCallDeltaEvent
  | ToolCallEndEvent
  | UsageEvent
  | MessageEndEvent
  | ProviderRawEvent
  | StreamErrorEvent;

export interface MessageStartEvent {
  readonly type: 'message-start';
  readonly messageId: MessageId;
  readonly model: string;
}

export interface TextDeltaEvent {
  readonly type: 'text-delta';
  readonly text: string;
}

export interface ThinkingDeltaEvent {
  readonly type: 'thinking-delta';
  readonly text: string;
}

/** Anthropic-style opaque signature attached to a thinking block. */
export interface ThinkingSignatureEvent {
  readonly type: 'thinking-signature';
  readonly signature: string;
}

export interface ToolCallStartEvent {
  readonly type: 'tool-call-start';
  readonly id: ToolCallId;
  readonly name: string;
}

/**
 * Partial tool-args streaming. Anthropic gates this behind a beta header
 * (fine-grained-tool-streaming-2025-05-14) and warns the JSON may be invalid
 * mid-stream. Consumers MUST NOT JSON.parse `jsonDelta` until tool-call-end.
 */
export interface ToolCallDeltaEvent {
  readonly type: 'tool-call-delta';
  readonly id: ToolCallId;
  readonly jsonDelta: string;
}

export interface ToolCallEndEvent {
  readonly type: 'tool-call-end';
  readonly id: ToolCallId;
  readonly input: unknown;
}

/** Cumulative usage update emitted as the stream progresses. */
export interface UsageEvent {
  readonly type: 'usage';
  readonly usage: Usage;
}

export interface MessageEndEvent {
  readonly type: 'message-end';
  readonly usage: Usage;
  readonly stopReason: StopReason;
}

/**
 * Escape hatch — any provider-specific event we don't normalize but want to
 * preserve in the session log (e.g. Anthropic citations, OpenAI annotations).
 * The agent loop ignores these; the session store records them verbatim.
 */
export interface ProviderRawEvent {
  readonly type: 'provider-raw';
  readonly provider: string;
  readonly payload: unknown;
}

export interface StreamErrorEvent {
  readonly type: 'error';
  readonly error: { readonly code: string; readonly message: string; readonly retryable: boolean };
}
