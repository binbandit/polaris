import type { Message } from './content.ts';
import type { HookId, ToolCallId, TurnId } from './ids.ts';
import type { PermissionDecision } from './permissions.ts';
import type { ToolDef } from './tool.ts';

/**
 * Hooks are deterministic interceptors around the agent loop. Inspired by
 * Claude Code's PreToolUse/PostToolUse and Crush's hookedTool pattern, but
 * with one rule we don't break: every interception emits a structured event
 * the user can see live. No invisible blocks (cf. claude-code #57201).
 */
export type HookEvent =
  | 'session.start'
  | 'session.end'
  | 'turn.start'
  | 'turn.end'
  | 'tool.before'
  | 'tool.after'
  | 'tool.error'
  | 'message.before' // about to send to provider
  | 'message.after' // received from provider
  | 'permission.ask'
  | 'compact.before'
  | 'compact.after';

export interface HookHandler<E extends HookEvent = HookEvent> {
  readonly id: HookId;
  readonly event: E;
  /** Owning plugin id; used for surfacing/diagnosing. */
  readonly source: string;
  /** Lower runs first; default 0. */
  readonly priority?: number;
  readonly handler: HookFn<E>;
}

export type HookFn<E extends HookEvent> = (
  payload: HookPayload<E>,
) => Promise<HookResult<E> | void> | HookResult<E> | void;

export type HookPayload<E extends HookEvent> = E extends 'tool.before'
  ? ToolBeforePayload
  : E extends 'tool.after'
    ? ToolAfterPayload
    : E extends 'tool.error'
      ? ToolErrorPayload
      : E extends 'message.before'
        ? MessageBeforePayload
        : E extends 'message.after'
          ? MessageAfterPayload
          : E extends 'permission.ask'
            ? PermissionAskPayload
            : E extends 'turn.start' | 'turn.end'
              ? TurnPayload
              : Record<string, never>;

export type HookResult<E extends HookEvent> = E extends 'tool.before'
  ? ToolBeforeResult
  : E extends 'message.before'
    ? MessageBeforeResult
    : E extends 'permission.ask'
      ? PermissionAskResult
      : void;

export interface ToolBeforePayload {
  readonly toolCallId: ToolCallId;
  readonly tool: ToolDef;
  readonly input: unknown;
  readonly turnId: TurnId;
}

/** Mutate input, deny outright, or substitute a synthetic result. */
export type ToolBeforeResult =
  | { readonly action: 'continue' }
  | { readonly action: 'rewrite-input'; readonly input: unknown; readonly note?: string }
  | { readonly action: 'deny'; readonly message: string }
  | { readonly action: 'substitute'; readonly output: unknown; readonly note?: string };

export interface ToolAfterPayload {
  readonly toolCallId: ToolCallId;
  readonly tool: ToolDef;
  readonly input: unknown;
  readonly output: unknown;
  readonly durationMs: number;
}

export interface ToolErrorPayload {
  readonly toolCallId: ToolCallId;
  readonly tool: ToolDef;
  readonly input: unknown;
  readonly error: Error;
}

export interface MessageBeforePayload {
  readonly messages: readonly Message[];
  readonly model: string;
  readonly providerId: string;
}

export type MessageBeforeResult =
  | { readonly action: 'continue' }
  | { readonly action: 'rewrite'; readonly messages: readonly Message[] }
  | { readonly action: 'cancel'; readonly reason: string };

export interface MessageAfterPayload {
  readonly model: string;
  readonly providerId: string;
}

export interface PermissionAskPayload {
  readonly tool: string;
  readonly inputPreview: unknown;
  readonly cwd: string;
}

export type PermissionAskResult =
  | { readonly action: 'continue' }
  | { readonly action: 'preempt'; readonly decision: PermissionDecision };

export interface TurnPayload {
  readonly turnId: TurnId;
}
