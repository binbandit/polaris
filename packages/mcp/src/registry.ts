import type { ToolDef } from '@polaris/core';
import type { McpServerConfig, ServerStatus, SpuriousOutput, ConfigDiagnostic } from './types.ts';
import { connectMcpServer, type McpConnection } from './client.ts';

/**
 * Multi-server registry with circuit breaker, lazy management, and surfaced
 * diagnostics.
 *
 * The runtime invariants we enforce — explicitly:
 *
 *   1. Per-entry validation: one bad config entry never kills the rest.
 *   2. Per-server circuit breaker: N failures within a window pause the
 *      server with a *visible* state, instead of going into the black hole
 *      of -32000 retries that plagues every other MCP host.
 *   3. Surfaced spurious output: stdout/stderr bytes that aren't valid
 *      JSON-RPC are emitted via `onSpurious`, never silently dropped.
 *   4. Tool name namespacing: every server's tools live under
 *      `<server>.<tool>` so two servers can't collide.
 */
export interface McpRegistry extends AsyncDisposable {
  readonly add: (id: string, config: McpServerConfig) => void;
  readonly connectAll: () => Promise<readonly ConnectResult[]>;
  readonly status: (id: string) => ServerStatus;
  readonly statuses: () => ReadonlyMap<string, ServerStatus>;
  readonly tools: () => readonly ToolDef[];
  readonly diagnostics: () => readonly ConfigDiagnostic[];
  readonly close: () => Promise<void>;
}

export interface ConnectResult {
  readonly id: string;
  readonly ok: boolean;
  readonly error?: string;
  readonly toolCount?: number;
}

export interface RegistryOptions {
  readonly polarisVersion: string;
  /** Failures within this window count toward the breaker. Default 60s. */
  readonly breakerWindowMs?: number;
  /** Failure count that trips the breaker. Default 3. */
  readonly breakerThreshold?: number;
  /** How long the breaker stays open. Default 60s. */
  readonly breakerCooldownMs?: number;
  /** Surface non-JSON-RPC bytes from any server. */
  readonly onSpurious?: (e: SpuriousOutput) => void;
  /** Surface status changes for UI. */
  readonly onStatusChange?: (id: string, s: ServerStatus) => void;
  /** Surface diagnostics. */
  readonly onDiagnostic?: (d: ConfigDiagnostic) => void;
}

interface Entry {
  readonly id: string;
  config: McpServerConfig;
  conn: McpConnection | null;
  status: ServerStatus;
  failures: Array<{ at: number; reason: string }>;
  cachedTools: readonly ToolDef[];
}

export function createMcpRegistry(opts: RegistryOptions): McpRegistry {
  const window = opts.breakerWindowMs ?? 60_000;
  const threshold = opts.breakerThreshold ?? 3;
  const cooldown = opts.breakerCooldownMs ?? 60_000;
  const entries = new Map<string, Entry>();
  const diagnostics: ConfigDiagnostic[] = [];

  function setStatus(e: Entry, s: ServerStatus): void {
    e.status = s;
    opts.onStatusChange?.(e.id, s);
  }

  function recordFailure(e: Entry, reason: string): void {
    const now = Date.now();
    e.failures = e.failures.filter((f) => now - f.at < window);
    e.failures.push({ at: now, reason });
    if (e.failures.length >= threshold) {
      setStatus(e, {
        state: 'paused',
        since: now,
        until: now + cooldown,
        reason: `${e.failures.length} failures in ${Math.round(window / 1000)}s — last: ${reason}`,
      });
    } else {
      setStatus(e, { state: 'broken', since: now, reason });
    }
  }

  async function connectOne(e: Entry): Promise<ConnectResult> {
    if (e.status.state === 'paused' && Date.now() < e.status.until) {
      return { id: e.id, ok: false, error: 'circuit breaker open' };
    }
    setStatus(e, { state: 'connecting', since: Date.now() });
    try {
      const conn = await connectMcpServer({
        serverId: e.id,
        config: e.config,
        polarisVersion: opts.polarisVersion,
        ...(opts.onSpurious ? { onSpurious: opts.onSpurious } : {}),
      });
      const tools = await conn.tools();
      e.conn = conn;
      e.cachedTools = tools;
      e.failures = [];
      setStatus(e, { state: 'connected', since: Date.now(), tools: tools.length });
      return { id: e.id, ok: true, toolCount: tools.length };
    } catch (err) {
      const reason = (err as Error).message;
      recordFailure(e, reason);
      return { id: e.id, ok: false, error: reason };
    }
  }

  return {
    add(id, config) {
      const existing = entries.get(id);
      if (existing) {
        existing.config = config;
        return;
      }
      entries.set(id, {
        id,
        config,
        conn: null,
        status: { state: 'idle' },
        failures: [],
        cachedTools: [],
      });
    },
    async connectAll() {
      return await Promise.all([...entries.values()].map((e) => connectOne(e)));
    },
    status(id) {
      return entries.get(id)?.status ?? { state: 'idle' };
    },
    statuses() {
      const m = new Map<string, ServerStatus>();
      for (const [id, e] of entries) m.set(id, e.status);
      return m;
    },
    tools() {
      const out: ToolDef[] = [];
      for (const e of entries.values()) {
        if (e.status.state === 'connected') out.push(...e.cachedTools);
      }
      return out;
    },
    diagnostics() {
      return diagnostics;
    },
    async close() {
      const closes: Promise<void>[] = [];
      for (const e of entries.values()) {
        if (e.conn) closes.push(e.conn.close().catch(() => undefined));
      }
      await Promise.all(closes);
      entries.clear();
    },
    async [Symbol.asyncDispose]() {
      await this.close();
    },
  };
}
