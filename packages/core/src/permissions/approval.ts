import type { ToolCallId } from '../types/ids.ts';
import type { ToolContext, ToolDef, ElicitFn } from '../types/tool.ts';
import type { EventBus } from '../events/bus.ts';
import type { EngineEventMap } from '../events/engine-events.ts';

/**
 * The Approval Module — responsible for everything about asking the user
 * before a tool runs. Keeps the Tool Runtime focused on its real job
 * (validate → hook → execute → hook); the Tool Runtime calls into here
 * when either the policy or the tool says "must ask," and gets back
 * a final allow/deny outcome.
 *
 * Lives next to the Permission Matcher because the two together answer
 * one question: "is this tool call allowed to proceed?"
 */

export interface ApprovalCall {
  readonly toolCallId: ToolCallId;
  readonly tool: ToolDef;
  readonly input: unknown;
  readonly cwd: string;
  readonly signal: AbortSignal;
  readonly elicit: ElicitFn;
}

export interface ApprovalOutcome {
  readonly allow: boolean;
  readonly reason: string;
}

/** Resolve the tool's own `needsApproval` gate against this specific call. */
export async function toolDemandsApproval(call: ApprovalCall): Promise<boolean> {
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
    log: NULL_LOGGER,
  };
  return Boolean(await need(call.input as never, ctx));
}

/**
 * Ask the user. Emits `permission.ask` before the prompt and
 * `permission.decided` after the response. Surfacing both events is the
 * "no invisible decisions" invariant we promised on (cf. claude-code #57201).
 */
export async function askApproval(
  call: ApprovalCall,
  deps: { readonly bus: EventBus<EngineEventMap> },
): Promise<ApprovalOutcome> {
  deps.bus.emit('permission.ask', {
    tool: call.tool.name,
    capabilities: call.tool.capabilities ?? [],
    inputPreview: call.input,
  });

  const decision = await call.elicit({ message: approvalPrompt(call) });

  if (decision.action === 'accept') {
    deps.bus.emit('permission.decided', {
      tool: call.tool.name,
      decision: { outcome: 'allow', source: 'user' },
    });
    return { allow: true, reason: 'user accepted' };
  }

  const reason = decision.action === 'decline' ? 'user declined' : 'cancelled by user';
  deps.bus.emit('permission.decided', {
    tool: call.tool.name,
    decision: { outcome: 'deny', source: 'user', reason },
  });
  return { allow: false, reason };
}

/** Render a tool call as a readable approval prompt. Internal. */
function approvalPrompt(call: ApprovalCall): string {
  const caps = call.tool.capabilities?.length
    ? ` (caps: ${call.tool.capabilities.join(', ')})`
    : '';
  return `Allow tool '${call.tool.name}'${caps} with input: ${previewInput(call.input)}?`;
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

const NULL_LOGGER: ToolContext['log'] = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};
