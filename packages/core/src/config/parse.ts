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

  const config: PolarisConfig = {
    defaults,
    mcpServers: {},
    hooks: [],
  };
  return { config, diagnostics };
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
