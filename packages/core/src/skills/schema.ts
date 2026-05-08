/**
 * Skill — a declarative, system-prompt-extending Module discovered on the
 * filesystem. Compatible with Claude Code's SKILL.md shape: a YAML
 * frontmatter block followed by a markdown body.
 *
 * The frontmatter declares metadata (name, when_to_use, allowed-tools,
 * activation triggers); the body is markdown that gets composed into the
 * agent's system prompt when the skill activates.
 */

export interface Skill {
  /** Stable id. Required. */
  readonly name: string;
  /** Short, human-readable. Surfaced in skill lists and used by the model
   *  to decide whether to invoke. Required. */
  readonly description: string;
  /** Long-form trigger guidance for the model. Optional. */
  readonly whenToUse?: string;
  /** Tool names this skill needs access to. Restricts the active tool list
   *  while the skill is invoked. */
  readonly allowedTools?: readonly string[];
  /** Glob(s) that trigger activation when the project tree contains a match. */
  readonly paths?: readonly string[];
  /** True → always active in this session. */
  readonly always?: boolean;
  /** Disable model auto-invocation. User-only via `/skill-name`. */
  readonly disableModelInvocation?: boolean;
  /** True → user can run this skill via /<name>. */
  readonly userInvocable?: boolean;
  /** Optional model override (M2). */
  readonly model?: string;
  /** The markdown body composed into the system prompt. */
  readonly body: string;
  /** Where this skill was loaded from — useful for diagnostics. */
  readonly source: string;
}

export interface SkillDiagnostic {
  readonly source: string;
  readonly severity: 'error' | 'warn';
  readonly message: string;
  readonly hint?: string;
}

export interface ParsedSkill {
  readonly skill: Skill | null;
  readonly diagnostics: readonly SkillDiagnostic[];
}
