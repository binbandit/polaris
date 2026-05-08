/**
 * MCP server configuration. The shape is intentionally compatible with
 * Claude Code's `.mcp.json` and Cursor's `mcp.json` so existing MCP server
 * definitions copy in unchanged. Per-entry validation means one bad entry
 * never kills the rest (cf. claude-code #39039).
 */

export type McpServerConfig = StdioServerConfig | HttpServerConfig | SseServerConfig;

export interface StdioServerConfig {
  readonly type?: 'stdio';
  readonly command: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  /** Timeout for the initial handshake. Defaults to 10s. */
  readonly handshakeTimeoutMs?: number;
}

export interface HttpServerConfig {
  readonly type: 'http';
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface SseServerConfig {
  /** Deprecated by spec 2025-11-25 but still accepted for older servers. */
  readonly type: 'sse';
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export type ServerStatus =
  | { readonly state: 'idle' }
  | { readonly state: 'connecting'; readonly since: number }
  | { readonly state: 'connected'; readonly since: number; readonly tools: number }
  | { readonly state: 'broken'; readonly since: number; readonly reason: string }
  | { readonly state: 'paused'; readonly since: number; readonly until: number; readonly reason: string };

export interface SpuriousOutput {
  readonly server: string;
  readonly stream: 'stdout' | 'stderr';
  readonly bytes: string;
  readonly at: number;
}

/**
 * Diagnostics surfaced when validation fails per-entry. The host's MCP plugin
 * displays these in the UI; the rest of the servers boot regardless.
 */
export interface ConfigDiagnostic {
  readonly server: string;
  readonly severity: 'error' | 'warn';
  readonly message: string;
  readonly hint?: string;
}
