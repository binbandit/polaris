import type { Skill } from './schema.ts';

/**
 * Compose the final system prompt: base prompt + active skills' bodies +
 * a brief index of available-but-inactive skills the model can request.
 *
 * Stable formatting: each skill is delimited so the model can identify
 * boundaries; the index uses a flat list for token efficiency.
 */
export interface ComposeOptions {
  /** Skills active for this turn (their body becomes part of the prompt). */
  readonly active: readonly Skill[];
  /**
   * Available skills (not auto-active). A one-line index helps the model
   * decide whether to ask the user to invoke one.
   */
  readonly available?: readonly Skill[];
}

export function composeSystemPrompt(base: string | undefined, opts: ComposeOptions): string {
  const parts: string[] = [];
  if (base && base.trim().length > 0) parts.push(base.trim());

  for (const s of opts.active) {
    parts.push(`<skill name="${s.name}">\n${s.body.trim()}\n</skill>`);
  }

  const inactive = (opts.available ?? []).filter(
    (s) => !opts.active.some((a) => a.name === s.name) && !s.disableModelInvocation,
  );
  if (inactive.length > 0) {
    const lines = inactive.map((s) => `- ${s.name}: ${s.description}`);
    parts.push(`<available-skills>\n${lines.join('\n')}\n</available-skills>`);
  }

  return parts.join('\n\n');
}
