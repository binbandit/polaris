import type { ToolResultOutput } from './content.ts';
import type { ToolCallId } from './ids.ts';

/**
 * JSON Schema 2020-12 (the canonical Polaris dialect). Providers that only
 * accept older drafts get a downcast at the edge.
 */
export type JSONSchema = Record<string, unknown>;

/**
 * Capability strings declare what a tool/plugin needs. The runtime gates
 * tool execution against the active permission policy.
 *
 * Format: `<domain>:<scope>` — e.g. `network:api.github.com`,
 * `fs:read:./src/**`, `env:GITHUB_TOKEN`, `process:spawn`.
 */
export type Capability = string;

/**
 * Canonical tool definition. All builtins, plugin tools, and MCP-bridged
 * tools normalize to this shape internally.
 */
export interface ToolDef<I = unknown, O = unknown> {
  /** Stable name, used by the model to call. Must match `^[a-zA-Z0-9_.-]+$`. */
  readonly name: string;
  /** Short, human-readable. Shown in TUI. */
  readonly title?: string;
  /** Long description handed to the model — shapes whether/when it picks the tool. */
  readonly description: string;
  /** Input schema — JSON Schema 2020-12, validated before execute(). */
  readonly inputSchema: JSONSchema;
  /** Optional output schema — when present, output is validated. */
  readonly outputSchema?: JSONSchema;
  /** Capability strings the tool requires. */
  readonly capabilities?: readonly Capability[];
  /** Safe to call concurrently with itself / other parallelSafe tools. */
  readonly parallelSafe?: boolean;
  /** True if execute() yields incremental ToolEvents the model should see live. */
  readonly streamPartial?: boolean;
  /**
   * Approval gate. Bool: always/never. Function: per-call decision against the
   * actual input. Vercel AI SDK v6 introduced this; we keep it.
   */
  readonly needsApproval?: boolean | ApprovalGate<I>;
  readonly execute: ToolExecutor<I, O>;
}

export type ApprovalGate<I> = (input: I, ctx: ToolContext) => boolean | Promise<boolean>;

export type ToolExecutor<I, O> = (
  input: I,
  ctx: ToolContext,
) => Promise<O> | AsyncIterable<ToolEvent<O>>;

/**
 * Streaming tool execution events. A tool that wants to surface progress
 * yields events; the runtime forwards them to the bus and (when configured)
 * to the model as partial tool results.
 */
export type ToolEvent<O = unknown> =
  | { readonly type: 'progress'; readonly message: string; readonly fraction?: number }
  | {
      readonly type: 'log';
      readonly level: 'debug' | 'info' | 'warn' | 'error';
      readonly message: string;
    }
  | { readonly type: 'partial'; readonly chunk: ToolResultOutput }
  | { readonly type: 'result'; readonly output: O };

/**
 * The context handed to a tool's `execute()`. Intentionally small — anything
 * larger goes through the plugin Host or explicit dependency injection.
 */
export interface ToolContext {
  readonly toolCallId: ToolCallId;
  /** Project root the user is working in. */
  readonly cwd: string;
  /** Caller cancels via this. Tools must respect it. */
  readonly signal: AbortSignal;
  /** Tools that need to ask the user (e.g. for missing args) elicit through this. */
  readonly elicit: ElicitFn;
  /** Structured logger scoped to this tool call. */
  readonly log: ToolLogger;
}

export type ElicitFn = (request: ElicitRequest) => Promise<ElicitResponse>;

export interface ElicitRequest {
  readonly message: string;
  readonly schema?: JSONSchema;
}

export type ElicitResponse =
  | { readonly action: 'accept'; readonly content?: unknown }
  | { readonly action: 'decline' }
  | { readonly action: 'cancel' };

export interface ToolLogger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

export type ToolChoice =
  | { readonly type: 'auto' }
  | { readonly type: 'required' }
  | { readonly type: 'none' }
  | { readonly type: 'tool'; readonly name: string };
