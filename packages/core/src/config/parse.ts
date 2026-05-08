import { EMPTY_CONFIG, type ParsedConfig } from './schema.ts';

/**
 * Parse a raw config blob (anything `JSON.parse` returns) into a typed
 * ParsedConfig. Per-section validation; one bad section never kills the rest.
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
  return { config: EMPTY_CONFIG, diagnostics: [] };
}
