import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { parseSkillFile } from './parse.ts';
import type { Skill, SkillDiagnostic } from './schema.ts';

/**
 * Walk a project root for SKILL.md files and parse each one. Searches both
 * `.polaris/skills/` (Polaris-native) and `.claude/skills/` (Claude-Code-
 * compatible) so existing skill libraries drop in unmodified.
 *
 * Each skill lives in its own directory: `<base>/<skill-name>/SKILL.md`.
 * Per-skill graceful degradation: one malformed SKILL.md never blocks
 * the rest from loading. The diagnostics array surfaces every problem
 * the host can render in the UI.
 */
export interface LoadSkillsResult {
  readonly skills: readonly Skill[];
  readonly diagnostics: readonly SkillDiagnostic[];
}

export interface LoadSkillsOptions {
  /** Override the directory list. Default: ['.polaris/skills', '.claude/skills']. */
  readonly searchDirs?: readonly string[];
}

const DEFAULT_DIRS = ['.polaris/skills', '.claude/skills'] as const;

export function loadSkillsDir(projectRoot: string, opts: LoadSkillsOptions = {}): LoadSkillsResult {
  const skills: Skill[] = [];
  const diagnostics: SkillDiagnostic[] = [];
  const seen = new Set<string>();

  for (const dir of opts.searchDirs ?? DEFAULT_DIRS) {
    const base = resolve(projectRoot, dir);
    if (!existsSync(base)) continue;
    let entries: string[];
    try {
      entries = readdirSync(base);
    } catch (e) {
      diagnostics.push({
        source: dir,
        severity: 'error',
        message: `Cannot read ${dir}: ${(e as Error).message}`,
      });
      continue;
    }

    for (const entry of entries) {
      const skillDir = resolve(base, entry);
      let s: ReturnType<typeof statSync>;
      try {
        s = statSync(skillDir);
      } catch {
        continue;
      }
      if (!s.isDirectory()) continue;
      const skillFile = resolve(skillDir, 'SKILL.md');
      if (!existsSync(skillFile)) continue;

      let content: string;
      try {
        content = readFileSync(skillFile, 'utf8');
      } catch (e) {
        diagnostics.push({
          source: relative(projectRoot, skillFile),
          severity: 'error',
          message: `Cannot read ${skillFile}: ${(e as Error).message}`,
        });
        continue;
      }

      const parsed = parseSkillFile(content, relative(projectRoot, skillFile));
      diagnostics.push(...parsed.diagnostics);
      if (!parsed.skill) continue;

      // Deduplicate: a skill with the same name found in both .polaris/skills
      // and .claude/skills wins from whichever was scanned first (project-
      // local Polaris dir before the Claude shared dir).
      if (seen.has(parsed.skill.name)) {
        diagnostics.push({
          source: parsed.skill.source,
          severity: 'warn',
          message: `Skill '${parsed.skill.name}' already loaded from a higher-priority directory; this copy is ignored`,
        });
        continue;
      }
      seen.add(parsed.skill.name);
      skills.push(parsed.skill);
    }
  }

  return { skills, diagnostics };
}
