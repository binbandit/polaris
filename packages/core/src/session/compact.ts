import type { EventBus } from '@/events/bus.ts';
import type { EngineEventMap } from '@/events/engine-events.ts';
import { CompactionConflict, CancelledError } from '@/errors.ts';
import type { SessionId, TurnId } from '@/types/ids.ts';
import type { Turn } from '@/types/session.ts';
import { ZERO_USAGE } from '@/types/usage.ts';
import type { SessionStore } from './store.ts';

/**
 * Session compaction Module.
 *
 * Goals (design tenets) we promised on:
 *   - **Deterministic**: same turns in → same compaction record out.
 *     The summarizer itself is non-deterministic (it's an LLM call), but
 *     the orchestration around it is.
 *   - **Single-flight**: the session-state transition active → compacting
 *     → active is a coarse lock. A second concurrent compactSession() for
 *     the same session rejects with CompactionConflict (vs opencode's
 *     double-compaction race, issue #26230).
 *   - **Resumable**: state is persisted before the LLM call so a crash
 *     mid-compact leaves the session in a recoverable place — either we
 *     have a summary or the next call detects the stuck 'compacting' state
 *     and recovers (recovery handler is M2).
 *   - **Previewable**: `preview: true` returns the plan without writing,
 *     so the user can `polaris compact --preview` and see what would
 *     change.
 *
 * Strategy: keep the N most-recent turns verbatim, collapse the older
 * tail into one summary turn that becomes the new logical history root.
 *
 * The compaction turn itself is a normal Turn whose request.content begins
 * with the COMPACTION_MARKER. Read-side helpers (listTurnsSinceCompaction)
 * use that marker to slice history at the latest compaction.
 */
export const COMPACTION_MARKER = '[polaris:compaction:v1]';
const DEFAULT_KEEP_RECENT = 4;

export interface CompactSessionOptions {
  readonly sessionId: SessionId;
  /** Function that summarizes a list of turns into a short text. */
  readonly summarize: (turns: readonly Turn[]) => Promise<string>;
  /** Number of recent turns kept verbatim. Default 4. */
  readonly keepRecent?: number;
  /** True → return the plan without persisting. */
  readonly preview?: boolean;
  /** Cancel via signal. Aborts before any write hits the store. */
  readonly signal?: AbortSignal;
}

export interface CompactionResult {
  readonly sessionId: SessionId;
  /** Number of older turns rolled up into the summary. */
  readonly summarized: number;
  /** Number of recent turns preserved unchanged. */
  readonly kept: number;
  /** The summary text. */
  readonly summary: string;
  /** True if this was a preview run (nothing persisted). */
  readonly preview: boolean;
  /** Id of the new compaction turn (only set when preview=false). */
  readonly compactionTurnId: TurnId | null;
  /** Sum of `usage.totalTokens` across the summarized turns. */
  readonly tokensBefore: number;
  /** Estimated tokens of the summary text (rough char/4 heuristic). */
  readonly tokensAfter: number;
}

export interface CompactDeps {
  readonly store: SessionStore;
  readonly bus: EventBus<EngineEventMap>;
}

export async function compactSession(
  deps: CompactDeps,
  opts: CompactSessionOptions,
): Promise<CompactionResult> {
  const { store, bus } = deps;
  const session = store.getSession(opts.sessionId);
  if (!session) {
    throw new Error(`No session ${opts.sessionId}`);
  }
  if (session.state === 'compacting') {
    throw new CompactionConflict();
  }

  const turns = store.listTurns(opts.sessionId);
  const keepRecent = opts.keepRecent ?? DEFAULT_KEEP_RECENT;
  const splitAt = Math.max(0, turns.length - keepRecent);
  const olderTurns = turns.slice(0, splitAt);
  const recentTurns = turns.slice(splitAt);

  const tokensBefore = olderTurns.reduce((acc, t) => acc + t.usage.totalTokens, 0);

  if (olderTurns.length === 0) {
    // Nothing to compact. Return a no-op result.
    return {
      sessionId: opts.sessionId,
      summarized: 0,
      kept: recentTurns.length,
      summary: '',
      preview: opts.preview ?? false,
      compactionTurnId: null,
      tokensBefore: 0,
      tokensAfter: 0,
    };
  }

  // Acquire the lock before we start the LLM call so a concurrent caller
  // sees state=compacting and rejects.
  if (!opts.preview) {
    store.updateSessionState(opts.sessionId, 'compacting');
  }
  bus.emit('compact.before', { sessionId: opts.sessionId, tokensBefore });

  let summary: string;
  try {
    if (opts.signal?.aborted) throw new CancelledError();
    summary = await opts.summarize(olderTurns);
    if (opts.signal?.aborted) throw new CancelledError();
  } catch (e) {
    // On error or cancel, restore the session to active so the next call
    // doesn't see a stuck 'compacting' state.
    if (!opts.preview) store.updateSessionState(opts.sessionId, 'active');
    throw e;
  }

  const tokensAfter = Math.ceil(summary.length / 4); // rough heuristic

  if (opts.preview) {
    return {
      sessionId: opts.sessionId,
      summarized: olderTurns.length,
      kept: recentTurns.length,
      summary,
      preview: true,
      compactionTurnId: null,
      tokensBefore,
      tokensAfter,
    };
  }

  // Persist the compaction turn. Its request.content carries the marker;
  // its messages array carries the summary as an assistant text part.
  const turn = store.createTurn({
    sessionId: opts.sessionId,
    parent: olderTurns[olderTurns.length - 1]?.id ?? null,
    request: {
      role: 'user',
      content: `${COMPACTION_MARKER}\nSummary of ${olderTurns.length} earlier turns:\n${summary}`,
    },
    model: '<compaction>',
    providerId: '<compaction>',
  });
  store.finishTurn(turn.id, {
    state: 'done',
    stopReason: 'end-turn',
    usage: { ...ZERO_USAGE, outputTokens: tokensAfter, totalTokens: tokensAfter },
    messages: [],
    toolCalls: [],
  });
  store.updateSessionState(opts.sessionId, 'active');
  bus.emit('compact.after', {
    sessionId: opts.sessionId,
    tokensBefore,
    tokensAfter,
  });

  return {
    sessionId: opts.sessionId,
    summarized: olderTurns.length,
    kept: recentTurns.length,
    summary,
    preview: false,
    compactionTurnId: turn.id,
    tokensBefore,
    tokensAfter,
  };
}

/**
 * Return the active history slice — turns from the most recent compaction
 * (inclusive) onwards. Used by SDK history rebuild after compaction so the
 * model never sees the rolled-up turns.
 */
export function listTurnsSinceCompaction(
  store: SessionStore,
  sessionId: SessionId,
): readonly Turn[] {
  const turns = store.listTurns(sessionId);
  // Walk from the end; the latest compaction turn anchors the slice.
  let cut = -1;
  for (let i = turns.length - 1; i >= 0; i--) {
    const req = turns[i]?.request;
    if (
      req &&
      typeof req === 'object' &&
      'content' in req &&
      typeof req.content === 'string' &&
      req.content.startsWith(COMPACTION_MARKER)
    ) {
      cut = i;
      break;
    }
  }
  if (cut === -1) return turns;
  return turns.slice(cut);
}
