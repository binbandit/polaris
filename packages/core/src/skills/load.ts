import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, relative, isAbsolute } from 'node:path';
import { parseSkillFile } from './parse.ts';
import type { Skill, SkillDiagnostic } from './schema.ts';

/**
 * Walk a project + user-global directories for SKILL.md files and parse
 * each one. Designed so existing skill libraries from other agent harnesses
 * drop in unmodified.
 *
 * Default search order (highest priority first — first match wins on
 * duplicate name):
 *
 *   1. `<project>/.polaris/skills`            project-local, Polaris-native
 *   2. `<project>/.claude/skills`             project-local, Claude-Code-compatible
 *   3. `~/.agents/skills`                     user-global, cross-harness convention
 *   4. `~/.claude/skills`                     user-global, Claude-Code-compatible
 *   5. `~/.polaris/skills`                    user-global, Polaris-native
 *
 * The cross-harness `~/.agents` directory is the emerging convention for
 * users who jump between harnesses — drop a skill there once and it works
 * in any harness that supports the standard. Polaris reads it eagerly.
 *
 * Each skill lives in its own directory: `<base>/<skill-name>/SKILL.md`.
 * Per-skill graceful degradation: one malformed SKILL.md never blocks
 * the rest from loading. Diagnostics surface every problem the host can
 * render in the UI.
 */
export interface LoadSkillsResult {
  readonly skills: readonly Skill[];
  readonly diagnostics: readonly SkillDiagnostic[];
}

export interface LoadSkillsOptions {
  /**
   * Override the directory list. Each entry is either:
   *   - relative path → resolved against `projectRoot`
   *   - absolute path → used as-is (e.g. `~`-expanded user-global dirs)
   */
  readonly searchDirs?: readonly string[];
  /**
   * Override the home directory used to resolve user-global defaults.
   * Useful in tests so they don't read the real user's skill library.
   */
  readonly homeDir?: string;
}

/** Project-local default dirs (relative to projectRoot). */
const PROJECT_DIRS = ['.polaris/skills', '.claude/skills'] as const;

/** User-global default subpaths under homeDir. */
const USER_GLOBAL_SUBDIRS = ['.agents/skills', '.claude/skills', '.polaris/skills'] as const;

export function loadSkillsDir(projectRoot: string, opts: LoadSkillsOptions = {}): LoadSkillsResult {
  const skills: Skill[] = [];
  const diagnostics: SkillDiagnostic[] = [];
  const seen = new Set<string>();

  const home = opts.homeDir ?? homedir();
  const dirs =
    opts.searchDirs ??
    ([
      ...PROJECT_DIRS,
      ...USER_GLOBAL_SUBDIRS.map((sub) => resolve(home, sub)),
    ] as const);

  for (const dir of dirs) {
    const base = isAbsolute(dir) ? dir : resolve(projectRoot, dir);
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
          source: prettySource(skillFile, projectRoot, home),
          severity: 'error',
          message: `Cannot read ${skillFile}: ${(e as Error).message}`,
        });
        continue;
      }

      const parsed = parseSkillFile(content, prettySource(skillFile, projectRoot, home));
      diagnostics.push(...parsed.diagnostics);
      if (!parsed.skill) continue;

      // Deduplicate: first dir to provide a skill wins. Project-local takes
      // precedence over user-global; warning surfaced for the override.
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

/**
 * Render a path nicely for diagnostics. Project-local stays relative;
 * user-global gets `~/...` so users recognise their own dotfiles.
 */
function prettySource(absPath: string, projectRoot: string, home: string): string {
  if (absPath.startsWith(`${projectRoot}/`) || absPath === projectRoot) {
    return relative(projectRoot, absPath);
  }
  if (absPath.startsWith(`${home}/`) || absPath === home) {
    return `~/${relative(home, absPath)}`;
  }
  return absPath;
}
