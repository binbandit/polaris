import type { PermissionPolicy, PermissionRule } from '../types/permissions.ts';
import {
  EMPTY_CONFIG,
  type ConfigDefaults,
  type ConfigDiagnostic,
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

  const config: PolarisConfig = {
    defaults,
    ...(permissions ? { permissions } : {}),
    mcpServers: {},
    hooks: [],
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
