import { ToolError, ValidationError } from '../errors.ts';
import type { EventBus } from '../events/bus.ts';
import type { EngineEventMap } from '../events/engine-events.ts';
import type { Matcher } from '../permissions/matcher.ts';
import type { ToolCallId, TurnId } from '../types/ids.ts';
import type { ToolContext, ToolDef, ToolEvent } from '../types/tool.ts';
import type { HookRegistry } from './hook-registry.ts';

/**
 * The tool runtime — the path between "model wants to call tool X with input Y"
 * and "tool result Z to feed back to the model." Wraps every call with hooks,
 * permissions, validation, timing, and surface events on the bus.
 *
 * Stays small: validation + hooks + permission + execute + event plumbing.
 * No retry policy, no caching — those are concerns of the agent loop or a
 * higher-level wrapper that decorates a ToolDef.
 */
export interface ToolRuntime {
  invoke(call: ToolInvocation): Promise<ToolInvocationOutcome>;
}

export interface ToolInvocation {
  readonly tool: ToolDef;
  readonly toolCallId: ToolCallId;
  readonly turnId: TurnId;
  readonly input: unknown;
  readonly cwd: string;
  readonly signal: AbortSignal;
  readonly elicit: ToolContext['elicit'];
}

export type ToolInvocationOutcome =
  | { readonly status: 'ok'; readonly output: unknown; readonly durationMs: number }
  | { readonly status: 'error'; readonly error: Error; readonly durationMs: number }
  | { readonly status: 'denied'; readonly reason: string }
  | { readonly status: 'substituted'; readonly output: unknown; readonly note?: string };

export interface ToolRuntimeDeps {
  readonly bus: EventBus<EngineEventMap>;
  readonly hooks: HookRegistry;
  readonly matcher: Matcher;
  readonly validate: (
    schema: import('../types/tool.ts').JSONSchema,
    input: unknown,
  ) => { ok: true } | { ok: false; error: string };
}

export function createToolRuntime(deps: ToolRuntimeDeps): ToolRuntime {
  return {
    async invoke(call) {
      const start = performance.now();

      // 1. Permission check (capability-scoped).
      const perm = deps.matcher.decide({
        tool: call.tool.name,
        capabilities: call.tool.capabilities ?? [],
        inputPreview: call.input,
        cwd: call.cwd,
      });
      deps.bus.emit('permission.decided', { tool: call.tool.name, decision: perm });

      // The matcher signals "must-ask" via outcome=deny + reason='must-ask'.
      // The tool itself can also gate via `needsApproval`. Either path lands
      // in elicit() — explicit user yes/no, never silent denial.
      const policyAsks = perm.outcome === 'deny' && perm.reason === 'must-ask';
      const toolAsks = await resolveToolApproval(call);
      if (policyAsks || toolAsks) {
        deps.bus.emit('permission.ask', {
          tool: call.tool.name,
          capabilities: call.tool.capabilities ?? [],
          inputPreview: call.input,
        });
        const decision = await call.elicit({
          message: approvalMessage(call),
        });
        if (decision.action !== 'accept') {
          const reason =
            decision.action === 'decline' ? 'user declined' : 'cancelled by user';
          deps.bus.emit('permission.decided', {
            tool: call.tool.name,
            decision: { outcome: 'deny', source: 'user', reason },
          });
          return { status: 'denied', reason };
        }
        deps.bus.emit('permission.decided', {
          tool: call.tool.name,
          decision: { outcome: 'allow', source: 'user' },
        });
      } else if (perm.outcome === 'deny') {
        return { status: 'denied', reason: perm.reason ?? 'denied by policy' };
      }

      // 2. Validate input.
      const v = deps.validate(call.tool.inputSchema, call.input);
      if (!v.ok) {
        const err = new ValidationError(`Invalid input for tool '${call.tool.name}': ${v.error}`, {
          schema: call.tool.inputSchema,
          input: call.input,
        });
        deps.bus.emit('tool.error', {
          turnId: call.turnId,
          toolCallId: call.toolCallId,
          tool: call.tool.name,
          error: err,
        });
        return { status: 'error', error: err, durationMs: performance.now() - start };
      }

      // 3. Pre-hook — may rewrite, deny, or substitute.
      const before = await deps.hooks.dispatch('tool.before', {
        toolCallId: call.toolCallId,
        tool: call.tool,
        input: call.input,
        turnId: call.turnId,
      });
      let effectiveInput = call.input;
      if (before?.action === 'deny') {
        return { status: 'denied', reason: before.message };
      }
      if (before?.action === 'substitute') {
        return { status: 'substituted', output: before.output, note: before.note };
      }
      if (before?.action === 'rewrite-input') {
        effectiveInput = before.input;
      }

      // 4. Emit before event for UI / logs.
      deps.bus.emit('tool.before', {
        turnId: call.turnId,
        toolCallId: call.toolCallId,
        tool: call.tool.name,
        input: effectiveInput,
      });

      // 5. Execute.
      const ctx: ToolContext = {
        toolCallId: call.toolCallId,
        cwd: call.cwd,
        signal: call.signal,
        elicit: call.elicit,
        log: makeLogger(call.tool.name, deps.bus),
      };

      try {
        const result = await runExecutor(call.tool, effectiveInput, ctx, (te) => {
          if (te.type === 'progress') {
            deps.bus.emit('tool.progress', {
              toolCallId: call.toolCallId,
              message: te.message,
              fraction: te.fraction,
            });
          }
        });
        const durationMs = performance.now() - start;
        deps.bus.emit('tool.after', {
          turnId: call.turnId,
          toolCallId: call.toolCallId,
          tool: call.tool.name,
          output: result,
          durationMs,
        });
        await deps.hooks.dispatch('tool.after', {
          toolCallId: call.toolCallId,
          tool: call.tool,
          input: effectiveInput,
          output: result,
          durationMs,
        });
        return { status: 'ok', output: result, durationMs };
      } catch (raw) {
        const err =
          raw instanceof Error
            ? raw
            : new ToolError('TOOL_EXECUTE_FAILED', String(raw), { tool: call.tool.name });
        const durationMs = performance.now() - start;
        deps.bus.emit('tool.error', {
          turnId: call.turnId,
          toolCallId: call.toolCallId,
          tool: call.tool.name,
          error: err as never,
        });
        await deps.hooks.dispatch('tool.error', {
          toolCallId: call.toolCallId,
          tool: call.tool,
          input: effectiveInput,
          error: err,
        });
        return { status: 'error', error: err, durationMs };
      }
    },
  };
}

async function resolveToolApproval(call: ToolInvocation): Promise<boolean> {
  const need = call.tool.needsApproval;
  if (need === undefined || need === false) return false;
  if (need === true) return true;
  // Function form: pass the input + a minimal context so the gate can
  // decide based on actual args (e.g. "needs approval iff path is in /etc").
  const ctx: ToolContext = {
    toolCallId: call.toolCallId,
    cwd: call.cwd,
    signal: call.signal,
    elicit: call.elicit,
    log: nullLogger,
  };
  return Boolean(await need(call.input as never, ctx));
}

const nullLogger: ToolContext['log'] = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

function approvalMessage(call: ToolInvocation): string {
  const caps = call.tool.capabilities?.length
    ? ` (caps: ${call.tool.capabilities.join(', ')})`
    : '';
  const inputPreview = previewInput(call.input);
  return `Allow tool '${call.tool.name}'${caps} with input: ${inputPreview}?`;
}

function previewInput(input: unknown): string {
  let s: string;
  try {
    s = typeof input === 'string' ? input : JSON.stringify(input);
  } catch {
    s = String(input);
  }
  return s.length > 240 ? `${s.slice(0, 237)}...` : s;
}

async function runExecutor<I, O>(
  tool: ToolDef<I, O>,
  input: I,
  ctx: ToolContext,
  onEvent: (e: ToolEvent<O>) => void,
): Promise<O> {
  const r = tool.execute(input, ctx);
  if (isAsyncIterable(r)) {
    let final: O | undefined;
    for await (const e of r) {
      onEvent(e);
      if (e.type === 'result') final = e.output;
    }
    if (final === undefined) {
      throw new ToolError('TOOL_NO_RESULT', `Tool '${tool.name}' yielded events but no 'result'`, {
        tool: tool.name,
      });
    }
    return final;
  }
  return await r;
}

function isAsyncIterable<T>(v: unknown): v is AsyncIterable<T> {
  return typeof v === 'object' && v !== null && Symbol.asyncIterator in v;
}

function makeLogger(tool: string, bus: EventBus<EngineEventMap>): ToolContext['log'] {
  // For now, route logs to console with a prefix; a structured log channel
  // on the bus is on the M1 list.
  void bus;
  const prefix = `[polaris/tool ${tool}]`;
  return {
    debug: (msg, fields) => console.debug(prefix, msg, fields ?? ''),
    info: (msg, fields) => console.info(prefix, msg, fields ?? ''),
    warn: (msg, fields) => console.warn(prefix, msg, fields ?? ''),
    error: (msg, fields) => console.error(prefix, msg, fields ?? ''),
  };
}
