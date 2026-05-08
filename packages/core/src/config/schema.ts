import type { PermissionPolicy } from '../types/permissions.ts';

/**
 * Polaris configuration — the typed shape of `.polaris/config.json`.
 *
 * Layered: enterprise > user > project. Most-restrictive default wins
 * (see `mergeConfigs`). Per-section graceful degradation: a bad section
 * yields a diagnostic, every other section still loads.
 */
export interface PolarisConfig {
  /** Defaults consulted by every Adapter that doesn't override them. */
  readonly defaults: ConfigDefaults;
  /** Permission policy. When undefined, DEFAULT_POLICY applies. */
  readonly permissions?: PermissionPolicy;
  /** MCP server map keyed by server id. */
  readonly mcpServers: Readonly<Record<string, McpServerConfigShape>>;
  /** Declarative shell-command hooks. */
  readonly hooks: readonly HookConfigEntry[];
}

export interface ConfigDefaults {
  readonly provider?: string;
  readonly model?: string;
  readonly systemPrompt?: string;
}

/**
 * MCP server config shape — a structural subset of the dedicated
 * @polaris/mcp McpServerConfig. We don't import that type here so the
 * core engine doesn't depend on the MCP package; the MCP plugin still
 * does its own deeper validation when it reads its slice.
 */
export type McpServerConfigShape =
  | { readonly type?: 'stdio'; readonly command: string; readonly args?: readonly string[]; readonly env?: Readonly<Record<string, string>>; readonly cwd?: string }
  | { readonly type: 'http'; readonly url: string; readonly headers?: Readonly<Record<string, string>> }
  | { readonly type: 'sse'; readonly url: string; readonly headers?: Readonly<Record<string, string>> };

/**
 * Declarative hook entry. Each entry binds an event to a shell command
 * (or, in the future, a JS plugin reference). This shape is intentionally
 * compatible with Claude Code's `hooks/hooks.json` so existing hook
 * configs copy in unmodified.
 */
export interface HookConfigEntry {
  readonly event: HookEventName;
  /** Shell command. Receives the event payload as JSON on stdin. */
  readonly command: string;
  /** Match-filter glob over tool names (for tool.* events). */
  readonly toolMatch?: string;
  /** Lower priority runs first; default 0. */
  readonly priority?: number;
  /** Timeout in ms; default 30_000. */
  readonly timeoutMs?: number;
}

export type HookEventName =
  | 'tool.before'
  | 'tool.after'
  | 'tool.error'
  | 'message.before'
  | 'message.after'
  | 'session.start'
  | 'session.end'
  | 'turn.start'
  | 'turn.end';

/**
 * The result of parsing a raw config blob. Diagnostics describe what
 * was rejected; the `config` field is always a complete (defaulted)
 * PolarisConfig so callers don't have to null-check sections.
 */
export interface ParsedConfig {
  readonly config: PolarisConfig;
  readonly diagnostics: readonly ConfigDiagnostic[];
}

export interface ConfigDiagnostic {
  readonly section: string;
  readonly severity: 'error' | 'warn';
  readonly message: string;
  readonly hint?: string;
}

export const EMPTY_CONFIG: PolarisConfig = {
  defaults: {},
  mcpServers: {},
  hooks: [],
};
