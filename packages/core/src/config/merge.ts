import { mergePolicies } from '../permissions/policy.ts';
import { EMPTY_CONFIG, type PolarisConfig } from './schema.ts';

/**
 * Merge layered configs. Convention: later arguments are more specific
 * and override earlier ones, with the explicit exception of permissions
 * (where the merged policy is *always* the most-restrictive — see
 * mergePolicies).
 *
 * Use case: enterprise + user + project, with project being most specific
 * for everything except security (where any layer can tighten).
 */
export function mergeConfigs(...layers: readonly PolarisConfig[]): PolarisConfig {
  if (layers.length === 0) return EMPTY_CONFIG;
  let merged: PolarisConfig = EMPTY_CONFIG;
  for (const layer of layers) {
    merged = mergeTwo(merged, layer);
  }
  return merged;
}

function mergeTwo(a: PolarisConfig, b: PolarisConfig): PolarisConfig {
  // Defaults: later wins per-field.
  const defaults = { ...a.defaults, ...b.defaults };

  // Permissions: most-restrictive default; rules concatenated.
  const policies = [a.permissions, b.permissions].filter(
    (p): p is NonNullable<typeof p> => p !== undefined,
  );
  const permissions = policies.length > 0 ? mergePolicies(...policies) : undefined;

  // mcpServers: by-key merge (later wins for the same id).
  const mcpServers = { ...a.mcpServers, ...b.mcpServers };

  // Hooks: concatenated.
  const hooks = [...a.hooks, ...b.hooks];

  return {
    defaults,
    ...(permissions ? { permissions } : {}),
    mcpServers,
    hooks,
  };
}
