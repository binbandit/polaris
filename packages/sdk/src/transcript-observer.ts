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

  // tool-call-start arrives separately from tool-call-end; bridge the name
  // across so the tool part can be assembled at end time.
  const pendingToolNames = new Map<string, string>();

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
      case 'thinking-delta': {
        const text = e.event.text;
        updateTurn(e.turnId, (t) => {
          const last = t.parts[t.parts.length - 1];
          if (last?.type === 'thinking') {
            const parts = t.parts.slice(0, -1);
            return { ...t, parts: [...parts, { type: 'thinking', text: last.text + text }] };
          }
          return { ...t, parts: [...t.parts, { type: 'thinking', text }] };
        });
        break;
      }
      case 'tool-call-start': {
        pendingToolNames.set(e.event.id as unknown as string, e.event.name);
        return; // no snapshot change yet — wait for end
      }
      case 'tool-call-end': {
        // Narrowed values must be lifted out of the switch — the updateTurn
        // closure runs later and TS can't carry the narrowing through it.
        const id = e.event.id;
        const input = e.event.input;
        const name = pendingToolNames.get(id as unknown as string) ?? 'unknown';
        pendingToolNames.delete(id as unknown as string);
        updateTurn(e.turnId, (t) => ({
          ...t,
          parts: [
            ...t.parts,
            {
              type: 'tool',
              toolCallId: id,
              name,
              input,
              isError: false,
              status: 'pending',
            },
          ],
        }));
        break;
      }
      default:
        return;
    }
    if (snapshot !== before) notify();
  };

  const updateToolPart = (
    turnId: TurnId,
    callId: ToolCallId,
    fn: (p: Extract<TurnPartView, { type: 'tool' }>) => Extract<TurnPartView, { type: 'tool' }>,
  ): void => {
    updateTurn(turnId, (t) => {
      const idx = t.parts.findIndex((p) => p.type === 'tool' && p.toolCallId === callId);
      if (idx < 0) return t;
      const target = t.parts[idx];
      if (target?.type !== 'tool') return t;
      const next = fn(target);
      if (next === target) return t;
      const parts = [...t.parts];
      parts[idx] = next;
      return { ...t, parts };
    });
  };

  const onToolBefore = (e: { readonly turnId: TurnId; readonly toolCallId: ToolCallId }) => {
    const before = snapshot;
    updateToolPart(e.turnId, e.toolCallId, (p) => ({ ...p, status: 'running' }));
    updateTurn(e.turnId, (t) => ({ ...t, status: 'tool-running' }));
    snapshot = { ...snapshot, status: 'tool-running' };
    if (snapshot !== before) notify();
  };

  const onToolAfter = (e: {
    readonly turnId: TurnId;
    readonly toolCallId: ToolCallId;
    readonly output: unknown;
  }) => {
    const before = snapshot;
    updateToolPart(e.turnId, e.toolCallId, (p) => ({
      ...p,
      status: 'done',
      output: e.output,
    }));
    if (snapshot !== before) notify();
  };

  const subs: Array<{ readonly [Symbol.dispose]: () => void }> = [];
  subs.push(bus.on('turn.start', onTurnStart));
  subs.push(bus.on('stream.event', onStreamEvent));
  subs.push(bus.on('tool.before', onToolBefore));
  subs.push(bus.on('tool.after', onToolAfter));
  subs.push(
    bus.on('error', (err) => {
      snapshot = {
        ...snapshot,
        errors: [
          ...snapshot.errors,
          { message: err.message, at: Date.now() },
        ],
      };
      notify();
    }),
  );
  subs.push(
    bus.on('permission.ask', (e) => {
      snapshot = {
        ...snapshot,
        pendingPermission: {
          tool: e.tool,
          capabilities: e.capabilities,
          inputPreview: e.inputPreview,
        },
        status: 'awaiting-permission',
      };
      notify();
    }),
  );
  subs.push(
    bus.on('permission.decided', () => {
      // After a decision the prior status is unknown without re-derivation.
      // Most realistic: tool was about to run, so the next event (tool.before
      // or stream.event) will set status correctly. Default back to streaming
      // if a turn is open, else idle.
      const status: TranscriptStatus = snapshot.currentTurnId ? 'streaming' : 'idle';
      snapshot = { ...snapshot, pendingPermission: null, status };
      notify();
    }),
  );
  subs.push(
    bus.on('turn.end', (e) => {
      const before = snapshot;
      updateTurn(e.turnId, (t) => ({ ...t, status: 'done', usage: e.usage }));
      snapshot = { ...snapshot, currentTurnId: null, status: 'idle' };
      if (snapshot !== before) notify();
    }),
  );
  subs.push(
    bus.on('usage.tick', (e) => {
      snapshot = { ...snapshot, usage: e.usage, costMicroUsd: e.costMicroUsd };
      notify();
    }),
  );
  subs.push(
    bus.on('tool.error', (e) => {
      const before = snapshot;
      updateToolPart(e.turnId, e.toolCallId, (p) => ({
        ...p,
        status: 'error',
        isError: true,
      }));
      if (snapshot !== before) notify();
    }),
  );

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
