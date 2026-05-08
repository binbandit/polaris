import type { PolarisError } from '../errors.ts';
import type { NormalizedEvent } from '../types/events.ts';
import type { SessionId, ToolCallId, TurnId } from '../types/ids.ts';
import type { PermissionDecision } from '../types/permissions.ts';
import type { Usage } from '../types/usage.ts';

/**
 * The canonical event map for the engine bus. Frontends, the session store,
 * the cost meter, the TUI, the SDK consumer all subscribe to a subset of
 * these. Events are append-only and faithfully represent what happened.
 */
export interface EngineEventMap {
  'session.start': { readonly sessionId: SessionId };
  'session.end': { readonly sessionId: SessionId };

  'turn.start': { readonly sessionId: SessionId; readonly turnId: TurnId };
  'turn.end': { readonly sessionId: SessionId; readonly turnId: TurnId; readonly usage: Usage };

  /** Provider stream events, post-normalization. */
  'stream.event': { readonly turnId: TurnId; readonly event: NormalizedEvent };

  /** Tool lifecycle. */
  'tool.before': {
    readonly turnId: TurnId;
    readonly toolCallId: ToolCallId;
    readonly tool: string;
    readonly input: unknown;
  };
  'tool.after': {
    readonly turnId: TurnId;
    readonly toolCallId: ToolCallId;
    readonly tool: string;
    readonly output: unknown;
    readonly durationMs: number;
  };
  'tool.error': {
    readonly turnId: TurnId;
    readonly toolCallId: ToolCallId;
    readonly tool: string;
    readonly error: PolarisError;
  };
  'tool.progress': {
    readonly toolCallId: ToolCallId;
    readonly message: string;
    readonly fraction?: number;
  };

  /** Permission gate. */
  'permission.ask': {
    readonly tool: string;
    readonly capabilities: readonly string[];
    readonly inputPreview: unknown;
  };
  'permission.decided': { readonly tool: string; readonly decision: PermissionDecision };

  /** Hook decisions surfaced to UI — never invisible (cf. claude-code #57201). */
  'hook.fired': {
    readonly hookId: string;
    readonly event: string;
    readonly source: string;
    readonly action: string;
    readonly note?: string;
  };

  /** Plugin lifecycle. */
  'plugin.loaded': { readonly id: string; readonly version: string };
  'plugin.unloaded': { readonly id: string };
  'plugin.error': { readonly id: string; readonly error: PolarisError };

  /** Cost meter ticks. The TUI's chrome subscribes to this. */
  'usage.tick': {
    readonly turnId: TurnId;
    readonly usage: Usage;
    readonly costMicroUsd: number;
  };

  /** Compaction. */
  'compact.before': { readonly sessionId: SessionId; readonly tokensBefore: number };
  'compact.after': {
    readonly sessionId: SessionId;
    readonly tokensBefore: number;
    readonly tokensAfter: number;
  };

  /** Generic engine-level error channel. */
  error: Error;
}
