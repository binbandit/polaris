import { createOwnerRegistry, type OwnerRegistry } from '@/runtime/owner-registry.ts';
import type { Skill } from './schema.ts';

/**
 * Skill registry — owner-scoped on top of OwnerRegistry. Same shape as
 * the Tool, Hook, and Provider registries.
 *
 * Skills are typically loaded from disk (loadSkillsDir) and registered
 * under the `'fs'` owner; future plugin-contributed skills can register
 * under their own plugin id, so hot-reload yanks them cleanly.
 */
export type SkillRegistry = OwnerRegistry<Skill>;

export function createSkillRegistry(): SkillRegistry {
  return createOwnerRegistry<Skill>({
    label: 'skill',
    keyOf: (s) => s.name,
  });
}
