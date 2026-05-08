import type { PermissionPolicy, PermissionRule } from '../types/permissions.ts';

/**
 * Default policy — sandboxed-by-default. Read of the project tree is allowed,
 * everything else asks. Explicit denies for things you almost never want a
 * model touching unattended.
 */
export const DEFAULT_POLICY: PermissionPolicy = {
  default: 'ask',
  trustReadOnly: false,
  scanInjections: true,
  rules: [
    // Always-deny set.
    { capability: 'fs:write:**/.env*', decision: 'deny', reason: 'never write env files' },
    { capability: 'fs:write:**/.git/**', decision: 'deny', reason: 'never write inside .git/' },
    { capability: 'bash:**', tool: '*', decision: 'ask' },
    { capability: 'network:**', tool: '*', decision: 'ask' },
    // Common allows for read-only access inside the project.
    { capability: 'fs:read:**', decision: 'allow', reason: 'project-tree reads ok' },
    { capability: 'fs:list:**', decision: 'allow', reason: 'project-tree listing ok' },
  ],
};

/**
 * Merge layered policies. Earlier layers (enterprise) take precedence over
 * later layers (project) — but explicit `deny` rules from any layer always win.
 */
export function mergePolicies(...layers: readonly PermissionPolicy[]): PermissionPolicy {
  if (layers.length === 0) return DEFAULT_POLICY;
  const rules: PermissionRule[] = [];
  for (const p of layers) rules.push(...p.rules);
  // Most restrictive `default` wins: deny > ask > allow.
  const ranks = { deny: 0, ask: 1, allow: 2 } as const;
  const def = layers.map((p) => p.default).reduce((a, b) => (ranks[a] <= ranks[b] ? a : b));
  return {
    default: def,
    trustReadOnly: layers.some((p) => p.trustReadOnly),
    scanInjections: layers.every((p) => p.scanInjections !== false),
    rules,
  };
}
