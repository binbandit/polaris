import { CancelledError } from '@/errors.ts';
import type { EventBus } from '@/events/bus.ts';
import type { EngineEventMap } from '@/events/engine-events.ts';
import type { HookRegistry } from '@/runtime/hook-registry.ts';
import type { ToolRegistry } from '@/runtime/tool-registry.ts';
import type { ToolRuntime } from '@/runtime/tool-runtime.ts';
import type { ToolCallId, TurnId } from '@/types/ids.ts';
import { ToolCallId as mkToolCallId } from '@/types/ids.ts';
import type {
  AssistantMessage,
  Message,
  Provider,
  StreamRequest,
  TextPart,
  ThinkingPart,
  ToolResultPart,
  ToolUsePart,
} from '@/types/index.ts';
import type { ElicitFn, ToolDef } from '@/types/tool.ts';
import type { ModelPricing, StopReason, Usage } from '@/types/usage.ts';
import { addUsage, computeCostMicroUsd, ZERO_USAGE } from '@/types/usage.ts';

/**
 * The agent loop.
 *
 * One call drives one Turn through to completion: stream from the provider,
 * dispatch tool calls when the model asks for them, feed results back, and
 * repeat until the model stops asking for tools.
 *
 * Surfaces every step on the bus. Persistence is up to the caller — the loop
 * yields its final state and accumulated messages, the caller decides how to
 * write them down.
 */
export interface AgentLoop {
  run(opts: AgentRunOptions): Promise<AgentRunResult>;
}

export interface AgentRunOptions {
  readonly turnId: TurnId;
  readonly provider: Provider;
  readonly model: string;
  readonly system?: StreamRequest['system'];
  readonly history: readonly Message[];
  readonly userMessage: Message;
  readonly cwd: string;
  readonly signal: AbortSignal;
  readonly elicit: ElicitFn;
  readonly providerOptions?: StreamRequest['providerOptions'];
  readonly maxOutputTokens?: number;
  readonly reasoning?: StreamRequest['reasoning'];
  /** Optional per-turn cap on tool-use round-trips. */
  readonly maxToolTurns?: number;
  /** Pricing for the current model — used to emit cost ticks. */
  readonly pricing?: ModelPricing;
}

export interface AgentRunResult {
  readonly stopReason: StopReason;
  readonly messages: readonly AssistantMessage[];
  readonly usage: Usage;
  readonly toolCalls: ReadonlyArray<{
    readonly id: ToolCallId;
    readonly name: string;
    readonly input: unknown;
    readonly output: unknown;
    readonly isError: boolean;
    readonly durationMs: number;
  }>;
}

export interface AgentLoopDeps {
  readonly bus: EventBus<EngineEventMap>;
  readonly tools: ToolRegistry;
  readonly toolRuntime: ToolRuntime;
  readonly hooks: HookRegistry;
}

export function createAgentLoop(deps: AgentLoopDeps): AgentLoop {
  return {
    async run(opts) {
      const { provider, model, signal, turnId } = opts;
      const messages: Message[] = [...opts.history, opts.userMessage];
      const assistantMessages: AssistantMessage[] = [];
      const toolCallRecords: Array<{
        id: ToolCallId;
        name: string;
        input: unknown;
        output: unknown;
        isError: boolean;
        durationMs: number;
      }> = [];
      const allTools = deps.tools.list();

      let totalUsage = ZERO_USAGE;
      let stopReason: StopReason = 'end-turn';
      let toolTurns = 0;
      const maxToolTurns = opts.maxToolTurns ?? 25;

      while (true) {
        if (signal.aborted) throw new CancelledError();

        // Pre-message hook — last chance to mutate or cancel.
        const before = await deps.hooks.dispatch('message.before', {
          messages,
          model,
          providerId: provider.id,
        });
        if (before?.action === 'cancel') {
          stopReason = 'cancelled';
          break;
        }
        const effectiveMessages = before?.action === 'rewrite' ? [...before.messages] : messages;

        // Stream from provider.
        const request: StreamRequest = {
          model,
          messages: effectiveMessages,
          system: opts.system,
          tools: allTools,
          providerOptions: opts.providerOptions,
          maxOutputTokens: opts.maxOutputTokens,
          reasoning: opts.reasoning,
        };

        const {
          messageContent,
          usage,
          stopReason: turnStop,
          toolCalls,
        } = await consumeStream(
          provider.stream(request, signal),
          turnId,
          deps.bus,
          opts.pricing,
          totalUsage, // see consumeStream doc — keeps usage.tick monotone
        );

        totalUsage = addUsage(totalUsage, usage);

        const assistant: AssistantMessage = {
          role: 'assistant',
          content: messageContent as ReadonlyArray<TextPart | ThinkingPart | ToolUsePart>,
        };
        messages.push(assistant);
        assistantMessages.push(assistant);

        await deps.hooks.dispatch('message.after', { model, providerId: provider.id });

        // If the model didn't ask for tools, we're done.
        if (turnStop !== 'tool-use' || toolCalls.length === 0) {
          stopReason = turnStop;
          break;
        }

        toolTurns += 1;
        if (toolTurns > maxToolTurns) {
          stopReason = 'max-tokens';
          break;
        }

        // Dispatch tool calls. Parallel-safe ones run together; everything
        // else serial. Future work: a topological scheduler.
        const groupedResults: ToolResultPart[] = [];
        const parallelGroup: typeof toolCalls = [];
        const serialGroup: typeof toolCalls = [];
        for (const tc of toolCalls) {
          const def = deps.tools.get(tc.name);
          if (def?.parallelSafe) parallelGroup.push(tc);
          else serialGroup.push(tc);
        }

        const runOne = async (tc: (typeof toolCalls)[number]): Promise<ToolResultPart> => {
          const def = deps.tools.get(tc.name);
          if (!def) {
            return {
              type: 'tool-result',
              toolCallId: tc.id,
              output: `Tool '${tc.name}' is not registered.`,
              isError: true,
            };
          }
          const out = await deps.toolRuntime.invoke({
            tool: def as ToolDef,
            toolCallId: tc.id,
            turnId,
            input: tc.input,
            cwd: opts.cwd,
            signal,
            elicit: opts.elicit,
          });
          if (out.status === 'denied') {
            return {
              type: 'tool-result',
              toolCallId: tc.id,
              output: `Permission denied: ${out.reason}`,
              isError: true,
            };
          }
          if (out.status === 'error') {
            toolCallRecords.push({
              id: tc.id,
              name: tc.name,
              input: tc.input,
              output: out.error.message,
              isError: true,
              durationMs: out.durationMs,
            });
            return {
              type: 'tool-result',
              toolCallId: tc.id,
              output: `Error: ${out.error.message}`,
              isError: true,
            };
          }
          if (out.status === 'substituted') {
            toolCallRecords.push({
              id: tc.id,
              name: tc.name,
              input: tc.input,
              output: out.output,
              isError: false,
              durationMs: 0,
            });
            return {
              type: 'tool-result',
              toolCallId: tc.id,
              output: stringifyOutput(out.output),
              isError: false,
            };
          }
          toolCallRecords.push({
            id: tc.id,
            name: tc.name,
            input: tc.input,
            output: out.output,
            isError: false,
            durationMs: out.durationMs,
          });
          return {
            type: 'tool-result',
            toolCallId: tc.id,
            output: stringifyOutput(out.output),
            isError: false,
          };
        };

        const parallel = await Promise.all(parallelGroup.map(runOne));
        groupedResults.push(...parallel);
        for (const tc of serialGroup) {
          groupedResults.push(await runOne(tc));
        }

        // Feed all results back as a single user message.
        messages.push({
          role: 'user',
          content: groupedResults,
        });
      }

      return {
        stopReason,
        messages: assistantMessages,
        usage: totalUsage,
        toolCalls: toolCallRecords,
      };
    },
  };
}

interface ConsumedStream {
  readonly messageContent: Array<TextPart | ThinkingPart | ToolUsePart>;
  readonly usage: Usage;
  readonly stopReason: StopReason;
  readonly toolCalls: Array<{ id: ToolCallId; name: string; input: unknown }>;
}

async function consumeStream(
  stream: AsyncIterable<import('@/types/events.ts').NormalizedEvent>,
  turnId: TurnId,
  bus: EventBus<EngineEventMap>,
  pricing: ModelPricing | undefined,
  /**
   * Usage accumulated across PREVIOUS streams in this same turn (each
   * tool round-trip starts a new stream). The provider's per-stream usage
   * is added to this baseline before being emitted as a usage.tick, so
   * downstream observers (cost meters, budget gates) see a monotonic
   * turn-cumulative value instead of a sawtooth that resets each stream.
   */
  priorUsage: Usage = ZERO_USAGE,
): Promise<ConsumedStream> {
  const content: Array<TextPart | ThinkingPart | ToolUsePart> = [];
  const toolCalls: Array<{ id: ToolCallId; name: string; input: unknown }> = [];
  let usage: Usage = ZERO_USAGE;
  let stopReason: StopReason = 'end-turn';

  // Coalesce text + thinking deltas into single parts in arrival order.
  let curText: TextPart | null = null;
  let curThinking: ThinkingPart | null = null;
  /** Track tool call names from the start event so end has them. */
  const toolNames = new Map<ToolCallId, string>();

  for await (const ev of stream) {
    bus.emit('stream.event', { turnId, event: ev });

    switch (ev.type) {
      case 'text-delta': {
        curThinking = null;
        if (!curText) {
          curText = { type: 'text', text: ev.text };
          content.push(curText);
        } else {
          // Mutate in place — content array holds the same reference.
          (curText as { text: string }).text += ev.text;
        }
        break;
      }
      case 'thinking-delta': {
        curText = null;
        if (!curThinking) {
          curThinking = { type: 'thinking', text: ev.text };
          content.push(curThinking);
        } else {
          (curThinking as { text: string }).text += ev.text;
        }
        break;
      }
      case 'thinking-signature': {
        if (curThinking) {
          (curThinking as { signature?: string }).signature = ev.signature;
        }
        break;
      }
      case 'tool-call-start': {
        toolNames.set(ev.id, ev.name);
        break;
      }
      case 'tool-call-delta': {
        // We intentionally don't accumulate partial JSON — providers vary in
        // whether mid-stream JSON is parseable. The full input arrives at
        // tool-call-end; partials are surfaced to subscribers via the bus
        // for live UI rendering only.
        break;
      }
      case 'tool-call-end': {
        const name = toolNames.get(ev.id) ?? 'unknown';
        const part: ToolUsePart = {
          type: 'tool-use',
          id: ev.id,
          name,
          input: ev.input,
        };
        content.push(part);
        toolCalls.push({ id: ev.id, name, input: ev.input });
        curText = null;
        curThinking = null;
        break;
      }
      case 'usage': {
        usage = ev.usage;
        if (pricing) {
          // Emit turn-cumulative numbers, not per-stream — see priorUsage
          // doc above. This is what every observer wants: the meter,
          // budget gate, status bar all expect a single monotonic series
          // for the lifetime of agent.run().
          const cumulative = addUsage(priorUsage, usage);
          bus.emit('usage.tick', {
            turnId,
            usage: cumulative,
            costMicroUsd: computeCostMicroUsd(cumulative, pricing),
          });
        }
        break;
      }
      case 'message-end': {
        usage = ev.usage;
        stopReason = ev.stopReason;
        break;
      }
      case 'error': {
        stopReason = 'error';
        break;
      }
      case 'message-start':
      case 'provider-raw':
      default:
        break;
    }
  }

  return { messageContent: content, usage, stopReason, toolCalls };
}

function stringifyOutput(output: unknown): string {
  if (typeof output === 'string') return output;
  try {
    return JSON.stringify(output, null, 2);
  } catch {
    return String(output);
  }
}

// Re-export the function-name-from-start tracking helper if any caller wants it.
export { mkToolCallId };
