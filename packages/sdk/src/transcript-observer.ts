import type { EngineEventMap, EventBus, ToolCallId, TurnId, Usage } from '@polaris/core';
import { ZERO_USAGE } from '@polaris/core';

/**
 * Read store for the engine event stream. Subscribe + getSnapshot is the
 * pattern React's useSyncExternalStore consumes directly — the same store
 * shape works for web clients and IDE hosts via the same primitives.
 *
 * The observer never mutates anything outside itself; it just folds the
 * append-only event log into a view shape every renderer can read.
 *
 * Snapshot identity: getSnapshot() returns the same reference until something
 * actually changes. Renderers that bail out on `===` (React, SolidJS,
 * Svelte's $state.snapshot) need this to avoid pointless work.
 */
export interface TranscriptObserver extends Disposable {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => TranscriptViewModel;
}

export interface TranscriptViewModel {
  readonly turns: ReadonlyArray<TurnView>;
  readonly currentTurnId: TurnId | null;
  readonly status: TranscriptStatus;
  readonly usage: Usage;
  readonly costMicroUsd: number;
  readonly pendingPermission: PermissionPrompt | null;
  readonly errors: ReadonlyArray<TranscriptError>;
}

export type TranscriptStatus =
  | 'idle'
  | 'streaming'
  | 'tool-running'
  | 'awaiting-permission'
  | 'error';

export interface TurnView {
  readonly id: TurnId;
  readonly status: 'streaming' | 'tool-running' | 'done' | 'error';
  readonly parts: ReadonlyArray<TurnPartView>;
  readonly usage?: Usage;
}

export type TurnPartView =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'thinking'; readonly text: string }
  | {
      readonly type: 'tool';
      readonly toolCallId: ToolCallId;
      readonly name: string;
      readonly input?: unknown;
      readonly output?: unknown;
      readonly isError: boolean;
      readonly status: 'pending' | 'running' | 'done' | 'error';
    };

export interface PermissionPrompt {
  readonly tool: string;
  readonly capabilities: readonly string[];
  readonly inputPreview: unknown;
}

export interface TranscriptError {
  readonly turnId?: TurnId;
  readonly message: string;
  readonly at: number;
}

const EMPTY_SNAPSHOT: TranscriptViewModel = {
  turns: [],
  currentTurnId: null,
  status: 'idle',
  usage: ZERO_USAGE,
  costMicroUsd: 0,
  pendingPermission: null,
  errors: [],
};

export function createTranscriptObserver(
  bus: EventBus<EngineEventMap>,
): TranscriptObserver {
  let snapshot: TranscriptViewModel = EMPTY_SNAPSHOT;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const l of listeners) l();
  };

  const updateTurn = (turnId: TurnId, fn: (t: TurnView) => TurnView): void => {
    const idx = snapshot.turns.findIndex((t) => t.id === turnId);
    if (idx < 0) return;
    const next = fn(snapshot.turns[idx]!);
    if (next === snapshot.turns[idx]) return;
    const turns = [...snapshot.turns];
    turns[idx] = next;
    snapshot = { ...snapshot, turns };
  };

  const onTurnStart = (e: { readonly turnId: TurnId }) => {
    const turn: TurnView = { id: e.turnId, status: 'streaming', parts: [] };
    snapshot = {
      ...snapshot,
      turns: [...snapshot.turns, turn],
      currentTurnId: e.turnId,
      status: 'streaming',
    };
    notify();
  };

  const onStreamEvent = (e: {
    readonly turnId: TurnId;
    readonly event: import('@polaris/core').NormalizedEvent;
  }) => {
    const before = snapshot;
    switch (e.event.type) {
      case 'text-delta': {
        const text = e.event.text;
        updateTurn(e.turnId, (t) => {
          const last = t.parts[t.parts.length - 1];
          if (last?.type === 'text') {
            const parts = t.parts.slice(0, -1);
            return { ...t, parts: [...parts, { type: 'text', text: last.text + text }] };
          }
          return { ...t, parts: [...t.parts, { type: 'text', text }] };
        });
        break;
      }
      default:
        return;
    }
    if (snapshot !== before) notify();
  };

  const subs: Array<{ readonly [Symbol.dispose]: () => void }> = [];
  subs.push(bus.on('turn.start', onTurnStart));
  subs.push(bus.on('stream.event', onStreamEvent));

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return snapshot;
    },
    [Symbol.dispose]() {
      for (const s of subs) s[Symbol.dispose]();
      listeners.clear();
    },
  };
}
