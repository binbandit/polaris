import type { McpServerConfig, ConfigDiagnostic } from './types.ts';

/**
 * Parse and validate a `mcpServers` map (Claude-Code-compatible shape).
 * Per-entry validation: one bad entry never kills the rest. The host
 * surfaces diagnostics; everything else boots normally. This is the
 * direct fix for the claude-code #39039 footgun where one malformed
 * `serverUrl` field disabled all user-level MCP servers.
 */
export interface ParsedMcpConfig {
  readonly servers: ReadonlyMap<string, McpServerConfig>;
  readonly diagnostics: readonly ConfigDiagnostic[];
}

export function parseMcpServers(raw: unknown): ParsedMcpConfig {
  const diagnostics: ConfigDiagnostic[] = [];
  const servers = new Map<string, McpServerConfig>();

  if (raw === undefined || raw === null) {
    return { servers, diagnostics };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      servers,
      diagnostics: [
        {
          server: '<root>',
          severity: 'error',
          message: '`mcpServers` must be an object whose keys are server ids',
        },
      ],
    };
  }

  for (const [id, entryRaw] of Object.entries(raw as Record<string, unknown>)) {
    const result = validateEntry(id, entryRaw);
    if (result.ok) {
      servers.set(id, result.config);
    } else {
      diagnostics.push(result.diagnostic);
    }
  }
  return { servers, diagnostics };
}

type EntryValidation =
  | { readonly ok: true; readonly config: McpServerConfig }
  | { readonly ok: false; readonly diagnostic: ConfigDiagnostic };

function validateEntry(id: string, entry: unknown): EntryValidation {
  if (!/^[a-zA-Z0-9_.-]+$/.test(id)) {
    return {
      ok: false,
      diagnostic: {
        server: id,
        severity: 'error',
        message: `Server id '${id}' contains invalid characters; allowed: [a-zA-Z0-9_.-]`,
      },
    };
  }
  if (typeof entry !== 'object' || entry === null) {
    return {
      ok: false,
      diagnostic: {
        server: id,
        severity: 'error',
        message: 'Entry must be an object',
      },
    };
  }
  const o = entry as Record<string, unknown>;
  const type = (o.type ?? (o.command ? 'stdio' : o.url ? 'http' : undefined)) as
    | 'stdio'
    | 'http'
    | 'sse'
    | undefined;

  if (!type) {
    return {
      ok: false,
      diagnostic: {
        server: id,
        severity: 'error',
        message: 'Cannot infer server type. Provide `command` (stdio) or `url` (http/sse).',
      },
    };
  }

  if (type === 'stdio') {
    if (typeof o.command !== 'string' || o.command.length === 0) {
      return {
        ok: false,
        diagnostic: {
          server: id,
          severity: 'error',
          message: 'stdio servers require a non-empty `command`',
        },
      };
    }
    if (o.args !== undefined && !Array.isArray(o.args)) {
      return {
        ok: false,
        diagnostic: {
          server: id,
          severity: 'error',
          message: '`args` must be a string array',
        },
      };
    }
    return {
      ok: true,
      config: {
        type: 'stdio',
        command: o.command,
        args: (o.args as string[] | undefined) ?? [],
        env: (o.env as Record<string, string> | undefined) ?? {},
        cwd: typeof o.cwd === 'string' ? o.cwd : undefined,
        handshakeTimeoutMs:
          typeof o.handshakeTimeoutMs === 'number' ? o.handshakeTimeoutMs : 10_000,
      } as McpServerConfig,
    };
  }

  if (type === 'http' || type === 'sse') {
    const url = typeof o.url === 'string' ? o.url : typeof o.serverUrl === 'string' ? o.serverUrl : undefined;
    if (!url) {
      return {
        ok: false,
        diagnostic: {
          server: id,
          severity: 'error',
          message: `${type} servers require a \`url\` field`,
          hint: 'serverUrl is the legacy alias and is also accepted',
        },
      };
    }
    try {
      new URL(url);
    } catch {
      return {
        ok: false,
        diagnostic: {
          server: id,
          severity: 'error',
          message: `Invalid url: ${url}`,
        },
      };
    }
    return {
      ok: true,
      config: {
        type,
        url,
        headers: (o.headers as Record<string, string> | undefined) ?? {},
      } as McpServerConfig,
    };
  }

  return {
    ok: false,
    diagnostic: { server: id, severity: 'error', message: `Unknown type '${String(type)}'` },
  };
}
