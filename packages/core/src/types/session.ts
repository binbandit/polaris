import type { ContentPart, Message, SystemPrompt } from './content.ts';
import type { MessageId, SessionId, ToolCallId, TurnId } from './ids.ts';
import type { StopReason, Usage } from './usage.ts';

/**
 * Sessions are a tree, not a list. Every Turn has a parent TurnId, so a fork
 * is a Turn with the same parent as another Turn. This unlocks deterministic
 * replay, A/B comparison, and "rewind to before this mistake."
 */
export interface Session {
  readonly id: SessionId;
  readonly title: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly state: SessionState;
  /** Working directory the session is bound to. */
  readonly cwd: string;
  /** Parent session, if this is a fork at the session level. */
  readonly parent: SessionId | null;
  /** Active branch tip — which turn is "current". */
  readonly headTurnId: TurnId | null;
  /** Cumulative usage across all turns in this session. */
  readonly cumulativeUsage: Usage;
}

export type SessionState = 'active' | 'archived' | 'compacting' | 'errored';

/**
 * A Turn is one user request and the assistant work it triggered (which may
 * include many tool round-trips). It is the atomic unit of forking and replay.
 */
export interface Turn {
  readonly id: TurnId;
  readonly sessionId: SessionId;
  /** null for the root turn. */
  readonly parent: TurnId | null;
  readonly createdAt: number;
  readonly endedAt: number | null;
  readonly state: TurnState;
  /** The user message that initiated this turn. */
  readonly request: Message;
  /** The complete sequence of assistant messages produced in this turn. */
  readonly messages: readonly TurnMessage[];
  /** Tool calls that occurred during this turn, in chronological order. */
  readonly toolCalls: readonly TurnToolCall[];
  readonly system: SystemPrompt | null;
  readonly model: string;
  readonly providerId: string;
  readonly stopReason: StopReason | null;
  readonly usage: Usage;
}

export type TurnState =
  | 'pending'
  | 'streaming'
  | 'awaiting-tool'
  | 'awaiting-approval'
  | 'done'
  | 'errored'
  | 'cancelled';

export interface TurnMessage {
  readonly id: MessageId;
  readonly content: readonly ContentPart[];
  readonly model: string;
  readonly stopReason: StopReason | null;
  readonly usage: Usage;
}

export interface TurnToolCall {
  readonly id: ToolCallId;
  readonly messageId: MessageId;
  readonly name: string;
  readonly input: unknown;
  readonly output: unknown;
  readonly isError: boolean;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly durationMs: number | null;
  /** Approval decision, if the tool gated. */
  readonly approval: ApprovalRecord | null;
}

export interface ApprovalRecord {
  readonly decision: 'allow' | 'deny' | 'allow-once' | 'allow-session';
  readonly decidedAt: number;
  readonly decidedBy: 'user' | 'policy' | 'ai-router';
  readonly reason?: string;
}
