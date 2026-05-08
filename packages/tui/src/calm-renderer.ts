import type { EngineEventMap, EventBus, ToolCallId, TurnId } from '@polaris/sdk';
import {
  formatCost,
  formatUsage,
  renderToolPart,
} from './presenter.ts';

/**
 * Calm line-oriented renderer. Subscribes to the engine bus and streams
 * presenter output to a write sink (stdout in production, a buffer in tests).
 *
 * Why event-driven, not snapshot-driven: streaming text needs to flush as
 * each delta arrives. A snapshot diff would either re-render the whole
 * partial line (flicker) or require an expensive line-level diff. Direct
 * event handling keeps the writer's state model tiny: "am I currently
 * extending a text line, or did I just close one?"
 *
 * Three implicit visual rules pinned by tests:
 *   1. The first text-delta on a fresh assistant message emits the header
 *      "assistant\n" and the indent "  " — subsequent deltas append.
 *   2. A tool-call-end always lands on its own row (newline before, newline
 *      pushed before any later text).
 *   3. turn.end writes the summary on a fresh line, regardless of state.
 */
export interface CalmRenderer extends Disposable {
  /**
   * Force-close any line currently being extended. Mostly useful for
   * tests; in production the renderer flushes naturally on turn.end.
   */
  readonly flush: () => void;
}

export interface CalmRendererOptions {
  readonly bus: EventBus<EngineEventMap>;
  readonly write: (chunk: string) => void;
  readonly width: number;
  readonly contextWindow?: number;
  readonly budgetMicroUsd?: number;
}

type TextOpenState =
  /** No line currently open — next write starts fresh. */
  | { readonly kind: 'closed' }
  /** Currently extending an indented text line; next text-delta appends. */
  | { readonly kind: 'text-open' };

export function createCalmRenderer(opts: CalmRendererOptions): CalmRenderer {
  const { bus, write } = opts;
  let state: TextOpenState = { kind: 'closed' };
  /** "have we emitted the assistant header yet for the current turn?" */
  let assistantHeaderEmitted = false;
  /** Track tool names from tool-call-start so end can format the line. */
  const toolNames = new Map<string, string>();
  /** Most-recent cumulative cost from usage.tick — read at turn.end time. */
  let lastCostMicroUsd = 0;

  const closeTextLine = () => {
    if (state.kind === 'text-open') {
      write('\n');
      state = { kind: 'closed' };
    }
  };

  const onStreamEvent = (e: {
    readonly turnId: TurnId;
    readonly event: import('@polaris/sdk').NormalizedEvent;
  }) => {
    switch (e.event.type) {
      case 'text-delta': {
        if (!assistantHeaderEmitted) {
          write('assistant\n');
          assistantHeaderEmitted = true;
        }
        if (state.kind !== 'text-open') {
          write('  ');
          state = { kind: 'text-open' };
        }
        write(e.event.text);
        break;
      }
      case 'tool-call-start': {
        toolNames.set(e.event.id as unknown as string, e.event.name);
        break;
      }
      case 'tool-call-end': {
        closeTextLine();
        const id = e.event.id as unknown as string;
        const name = toolNames.get(id) ?? 'unknown';
        toolNames.delete(id);
        const line = renderToolPart({
          type: 'tool',
          toolCallId: e.event.id as ToolCallId,
          name,
          input: e.event.input,
          isError: false,
          status: 'pending',
        });
        write(`${line}\n`);
        break;
      }
      default:
        return;
    }
  };

  const onTurnStart = () => {
    assistantHeaderEmitted = false;
  };

  const onTurnEnd = (e: {
    readonly turnId: TurnId;
    readonly usage: import('@polaris/sdk').Usage;
  }) => {
    closeTextLine();
    // Inline summary so we don't need TurnView yet — we have everything.
    const usageStr = formatUsage(e.usage);
    const segs: string[] = ['end-turn'];
    if (usageStr) segs.push(usageStr);
    segs.push(formatCost(lastCostMicroUsd));
    if (opts.contextWindow) {
      const used = e.usage.inputTokens + e.usage.cacheReadInputTokens + e.usage.outputTokens;
      const pct = Math.round((used / opts.contextWindow) * 100);
      segs.push(`${pct}% ctx`);
    }
    write(`  ${segs.join('  ·  ')}\n`);
    // Reset cost tracker for the next turn.
    lastCostMicroUsd = 0;
  };

  const onUsageTick = (e: { readonly costMicroUsd: number }) => {
    lastCostMicroUsd = e.costMicroUsd;
  };

  const onError = (err: Error) => {
    closeTextLine();
    write(`  error  ·  ${err.message}\n`);
  };

  const subs = [
    bus.on('turn.start', onTurnStart),
    bus.on('turn.end', onTurnEnd),
    bus.on('stream.event', onStreamEvent),
    bus.on('usage.tick', onUsageTick),
    bus.on('error', onError),
  ];

  return {
    flush: closeTextLine,
    [Symbol.dispose]() {
      for (const s of subs) s[Symbol.dispose]();
    },
  };
}
