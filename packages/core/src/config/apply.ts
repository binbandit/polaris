import type { EngineOptions } from '../engine.ts';
import type { PolarisConfig } from './schema.ts';

/**
 * Adapter from a parsed PolarisConfig to the EngineOptions shape.
 *
 * The Engine takes a small, focused options bag at construction; the
 * config is a richer document that includes plugin-specific sections
 * the Engine knows nothing about (mcpServers, hooks). This helper
 * extracts only the pieces the Engine consumes — today, just permissions.
 *
 * Plugin Adapters (MCP plugin, hooks-from-config, etc.) read their own
 * sections directly off the PolarisConfig, not through here.
 */
export function configToEngineOptions(config: PolarisConfig): EngineOptions {
  const opts: { -readonly [K in keyof EngineOptions]: EngineOptions[K] } = {};
  if (config.permissions) opts.policy = config.permissions;
  return opts;
}
