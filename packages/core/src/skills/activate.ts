import { compileGlob } from '@/glob.ts';
import type { Skill } from './schema.ts';

/**
 * Decide which skills are active for a given turn. Two activation modes
 * land in the first cut:
 *
 *   `always: true`   — always active in this session
 *   `paths: [...]`   — active when the project tree contains a matching file
 *
 * Description-only skills (the common case) are NOT auto-active. The
 * model still sees their existence via the system-prompt index that
 * `composeSystemPrompt` builds, and a future tool will let the model
 * load one explicitly. That's intentionally Claude-Code's progressive-
 * disclosure pattern: skills don't pollute every turn's context just
 * by existing.
 */
export interface ActivationContext {
  /** Files present in the project root (relative paths). For `paths` matching. */
  readonly projectFiles?: readonly string[];
  /** User-invoked skill names (via `/skill-name`). Always activate these. */
  readonly invoked?: readonly string[];
}

export function selectActiveSkills(
  skills: readonly Skill[],
  ctx: ActivationContext = {},
): readonly Skill[] {
  const active: Skill[] = [];
  const invokedSet = new Set(ctx.invoked ?? []);
  const projectFiles = ctx.projectFiles ?? [];

  for (const skill of skills) {
    if (skill.always) {
      active.push(skill);
      continue;
    }
    if (invokedSet.has(skill.name)) {
      active.push(skill);
      continue;
    }
    if (skill.paths && skill.paths.length > 0) {
      const matchers = skill.paths.map((p) => compileGlob(p));
      if (projectFiles.some((f) => matchers.some((m) => m(f)))) {
        active.push(skill);
        continue;
      }
    }
  }
  return active;
}
