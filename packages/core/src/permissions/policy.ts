import type { PermissionPolicy, PermissionRule } from '@/types/permissions.ts';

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
 * YOLO policy — auto-approves every tool that isn't explicitly denied.
 *
 * The research is unambiguous about why this default-off matters:
 *   - Goose Operation Pale Fire (Jan 2026): invisible-Unicode prompt
 *     injection in a recipe triggered tools because YOLO was on.
 *   - Roo Code's auto-approve terminal-exec class trips enterprise CVE.
 *   - Crush 16-hour YOLO CPU melt via auto-approved infinite loop.
 *
 * So this policy keeps the *hard denies* from DEFAULT_POLICY (writes to
 * .env*, .git/, etc.) and otherwise sets default='allow'. The CLI also
 * pairs this with:
 *   - a loud banner on every turn
 *   - a budget cap that halts runaway loops
 * — both opt-in friction the research literally recommends.
 *
 * Use only when you understand the implications. The flag is named
 * `--yolo` deliberately so callers can't pretend they didn't know.
 */
export const YOLO_POLICY: PermissionPolicy = {
  default: 'allow',
  trustReadOnly: false,
  scanInjections: true,
  rules: DEFAULT_POLICY.rules.filter((r) => r.decision === 'deny'),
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
