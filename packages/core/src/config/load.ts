import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseConfig } from './parse.ts';
import type { ConfigDiagnostic, ParsedConfig } from './schema.ts';
import { EMPTY_CONFIG } from './schema.ts';

/**
 * Read and parse a config file from disk. Missing files yield an empty
 * ParsedConfig (no diagnostic — absent config is valid). Bad JSON or
 * read errors land in the diagnostics array.
 */
export function loadConfigFile(path: string): ParsedConfig {
  if (!existsSync(path)) {
    return { config: EMPTY_CONFIG, diagnostics: [] };
  }
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (e) {
    return {
      config: EMPTY_CONFIG,
      diagnostics: [
        {
          section: '<file>',
          severity: 'error',
          message: `Cannot read ${path}: ${(e as Error).message}`,
        },
      ],
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    return {
      config: EMPTY_CONFIG,
      diagnostics: [
        {
          section: '<file>',
          severity: 'error',
          message: `${path} is not valid JSON: ${(e as Error).message}`,
        },
      ],
    };
  }
  return parseConfig(parsed);
}

/**
 * Convenience: load `<projectRoot>/.polaris/config.json` if it exists.
 */
export function loadProjectConfig(projectRoot: string): ParsedConfig {
  return loadConfigFile(resolve(projectRoot, '.polaris', 'config.json'));
}

/**
 * Compose two diagnostic arrays. Used when loading from multiple files
 * and you want to keep all diagnostics together.
 */
export function concatDiagnostics(
  ...arrays: ReadonlyArray<readonly ConfigDiagnostic[]>
): readonly ConfigDiagnostic[] {
  return arrays.flat();
}
