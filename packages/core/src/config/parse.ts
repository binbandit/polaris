import type { PermissionPolicy, PermissionRule } from '../types/permissions.ts';
import {
  EMPTY_CONFIG,
  type ConfigDefaults,
  type ConfigDiagnostic,
  type HookConfigEntry,
  type HookEventName,
  type McpServerConfigShape,
  type ParsedConfig,
  type PolarisConfig,
} from './schema.ts';

/**
 * Parse a raw config blob into a typed ParsedConfig. Per-section
 * validation; one bad section never kills the rest.
 *
 * Forward-compat: unknown fields are silently ignored (we'd rather let
 * a 0.x config keep working under a 0.y engine than greet upgraders
 * with diagnostics for fields they removed). Wrong-typed fields drop
 * with a diagnostic — those are real bugs.
 */
export function parseConfig(raw: unknown): ParsedConfig {
  if (raw === undefined || raw === null) {
    return { config: EMPTY_CONFIG, diagnostics: [] };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      config: EMPTY_CONFIG,
      diagnostics: [
        { section: '<root>', severity: 'error', message: 'Config must be an object' },
      ],
    };
  }
  const obj = raw as Record<string, unknown>;
  const diagnostics: ConfigDiagnostic[] = [];

  const defaults = parseDefaults(obj.defaults, diagnostics);
  const permissions = parsePermissions(obj.permissions, diagnostics);
  const mcpServers = parseMcpServers(obj.mcpServers, diagnostics);
  const hooks = parseHooks(obj.hooks, diagnostics);

  const config: PolarisConfig = {
    defaults,
    ...(permissions ? { permissions } : {}),
    mcpServers,
    hooks,
  };
  return { config, diagnostics };
}

const VALID_DEFAULTS = new Set(['allow', 'deny', 'ask']);
const VALID_DECISIONS = new Set(['allow', 'deny', 'ask']);

function parsePermissions(
  raw: unknown,
  diagnostics: ConfigDiagnostic[],
): PermissionPolicy | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    diagnostics.push({
      section: 'permissions',
      severity: 'error',
      message: '`permissions` must be an object',
    });
    return undefined;
  }
  const o = raw as Record<string, unknown>;
  const def = o.default;
  if (typeof def !== 'string' || !VALID_DEFAULTS.has(def)) {
    diagnostics.push({
      section: 'permissions',
      severity: 'error',
      message: `permissions.default must be one of ${[...VALID_DEFAULTS].join(', ')}`,
    });
    return undefined;
  }
  const rulesRaw = o.rules;
  if (rulesRaw !== undefined && !Array.isArray(rulesRaw)) {
    diagnostics.push({
      section: 'permissions',
      severity: 'error',
      message: 'permissions.rules must be an array',
    });
    return undefined;
  }
  const rules: PermissionRule[] = [];
  for (const [i, entry] of (rulesRaw ?? []).entries()) {
    const rule = parseRule(entry, i, diagnostics);
    if (rule) rules.push(rule);
  }
  return {
    default: def as PermissionPolicy['default'],
    rules,
    trustReadOnly: typeof o.trustReadOnly === 'boolean' ? o.trustReadOnly : undefined,
    scanInjections: typeof o.scanInjections === 'boolean' ? o.scanInjections : undefined,
  } as PermissionPolicy;
}

function parseMcpServers(
  raw: unknown,
  diagnostics: ConfigDiagnostic[],
): Readonly<Record<string, McpServerConfigShape>> {
  if (raw === undefined) return {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    diagnostics.push({
      section: 'mcpServers',
      severity: 'error',
      message: 'mcpServers must be an object keyed by server id',
    });
    return {};
  }
  const out: Record<string, McpServerConfigShape> = {};
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    const cfg = parseMcpEntry(id, entry, diagnostics);
    if (cfg) out[id] = cfg;
  }
  return out;
}

function parseMcpEntry(
  id: string,
  entry: unknown,
  diagnostics: ConfigDiagnostic[],
): McpServerConfigShape | null {
  const tag = `mcpServers.${id}`;
  if (typeof entry !== 'object' || entry === null) {
    diagnostics.push({ section: tag, severity: 'error', message: 'entry must be an object' });
    return null;
  }
  const o = entry as Record<string, unknown>;
  const explicitType = o.type;
  const inferred =
    explicitType === undefined
      ? typeof o.command === 'string'
        ? 'stdio'
        : typeof o.url === 'string' || typeof o.serverUrl === 'string'
          ? 'http'
          : undefined
      : explicitType;

  if (inferred === 'stdio' || inferred === undefined) {
    if (typeof o.command !== 'string' || o.command.length === 0) {
      diagnostics.push({
        section: tag,
        severity: 'error',
        message: 'stdio MCP servers require a non-empty `command`',
      });
      return null;
    }
    if (o.args !== undefined && !Array.isArray(o.args)) {
      diagnostics.push({ section: tag, severity: 'error', message: '`args` must be a string array' });
      return null;
    }
    return {
      type: 'stdio',
      command: o.command,
      ...(Array.isArray(o.args) ? { args: o.args as string[] } : {}),
      ...(typeof o.env === 'object' && o.env !== null ? { env: o.env as Record<string, string> } : {}),
      ...(typeof o.cwd === 'string' ? { cwd: o.cwd } : {}),
    };
  }

  if (inferred === 'http' || inferred === 'sse') {
    const url =
      typeof o.url === 'string' ? o.url : typeof o.serverUrl === 'string' ? o.serverUrl : undefined;
    if (!url) {
      diagnostics.push({
        section: tag,
        severity: 'error',
        message: `${inferred} MCP servers require a \`url\` field`,
      });
      return null;
    }
    return {
      type: inferred,
      url,
      ...(typeof o.headers === 'object' && o.headers !== null
        ? { headers: o.headers as Record<string, string> }
        : {}),
    };
  }

  diagnostics.push({
    section: tag,
    severity: 'error',
    message: `Unknown MCP server type '${String(explicitType)}'`,
  });
  return null;
}

const VALID_HOOK_EVENTS = new Set<HookEventName>([
  'tool.before',
  'tool.after',
  'tool.error',
  'message.before',
  'message.after',
  'session.start',
  'session.end',
  'turn.start',
  'turn.end',
]);

function parseHooks(raw: unknown, diagnostics: ConfigDiagnostic[]): readonly HookConfigEntry[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    diagnostics.push({ section: 'hooks', severity: 'error', message: '`hooks` must be an array' });
    return [];
  }
  const out: HookConfigEntry[] = [];
  for (const [i, entry] of raw.entries()) {
    const tag = `hooks[${i}]`;
    if (typeof entry !== 'object' || entry === null) {
      diagnostics.push({ section: tag, severity: 'error', message: 'hook entry must be an object' });
      continue;
    }
    const e = entry as Record<string, unknown>;
    if (typeof e.event !== 'string' || !VALID_HOOK_EVENTS.has(e.event as HookEventName)) {
      diagnostics.push({
        section: tag,
        severity: 'error',
        message: `hook.event must be one of ${[...VALID_HOOK_EVENTS].join(', ')}`,
      });
      continue;
    }
    if (typeof e.command !== 'string' || e.command.length === 0) {
      diagnostics.push({
        section: tag,
        severity: 'error',
        message: 'hook.command must be a non-empty string',
      });
      continue;
    }
    out.push({
      event: e.event as HookEventName,
      command: e.command,
      ...(typeof e.toolMatch === 'string' ? { toolMatch: e.toolMatch } : {}),
      ...(typeof e.priority === 'number' ? { priority: e.priority } : {}),
      ...(typeof e.timeoutMs === 'number' ? { timeoutMs: e.timeoutMs } : {}),
    });
  }
  return out;
}

function parseRule(
  entry: unknown,
  index: number,
  diagnostics: ConfigDiagnostic[],
): PermissionRule | null {
  const tag = `permissions.rules[${index}]`;
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    diagnostics.push({ section: tag, severity: 'error', message: 'rule must be an object' });
    return null;
  }
  const e = entry as Record<string, unknown>;
  if (typeof e.capability !== 'string' || e.capability.length === 0) {
    diagnostics.push({
      section: tag,
      severity: 'error',
      message: 'rule.capability must be a non-empty string',
    });
    return null;
  }
  if (typeof e.decision !== 'string' || !VALID_DECISIONS.has(e.decision)) {
    diagnostics.push({
      section: tag,
      severity: 'error',
      message: `rule.decision must be one of ${[...VALID_DECISIONS].join(', ')}`,
    });
    return null;
  }
  const rule: PermissionRule = {
    capability: e.capability,
    decision: e.decision as PermissionRule['decision'],
    ...(typeof e.tool === 'string' ? { tool: e.tool } : {}),
    ...(typeof e.reason === 'string' ? { reason: e.reason } : {}),
  };
  return rule;
}

function parseDefaults(raw: unknown, diagnostics: ConfigDiagnostic[]): ConfigDefaults {
  if (raw === undefined) return {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    diagnostics.push({
      section: 'defaults',
      severity: 'error',
      message: '`defaults` must be an object',
    });
    return {};
  }
  const o = raw as Record<string, unknown>;
  const out: { -readonly [K in keyof ConfigDefaults]: ConfigDefaults[K] } = {};
  for (const field of ['provider', 'model', 'systemPrompt'] as const) {
    if (o[field] === undefined) continue;
    if (typeof o[field] !== 'string') {
      diagnostics.push({
        section: 'defaults',
        severity: 'error',
        message: `defaults.${field} must be a string; got ${typeof o[field]}`,
      });
      continue;
    }
    out[field] = o[field] as string;
  }
  return out;
}
