import { parse as parseYaml } from 'yaml';
import type { ParsedSkill, Skill, SkillDiagnostic } from './schema.ts';

/**
 * Parse a SKILL.md file into a Skill. Returns `{ skill: null, diagnostics }`
 * on any structural problem so callers can surface the diagnostic without
 * crashing.
 *
 * Format (Claude-Code-compatible):
 *
 *   ---
 *   name: skill-id
 *   description: ...
 *   ...other frontmatter...
 *   ---
 *
 *   markdown body
 */
export function parseSkillFile(content: string, source: string): ParsedSkill {
  const split = splitFrontmatter(content);
  if (!split) {
    return {
      skill: null,
      diagnostics: [
        {
          source,
          severity: 'error',
          message: 'SKILL.md must begin with a YAML frontmatter block (--- ... ---)',
        },
      ],
    };
  }
  const { frontmatter, body } = split;

  let parsed: unknown;
  try {
    parsed = parseYaml(frontmatter);
  } catch (e) {
    return {
      skill: null,
      diagnostics: [
        {
          source,
          severity: 'error',
          message: `Frontmatter is not valid YAML: ${(e as Error).message}`,
        },
      ],
    };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      skill: null,
      diagnostics: [
        { source, severity: 'error', message: 'Frontmatter must be a YAML mapping' },
      ],
    };
  }

  const o = parsed as Record<string, unknown>;
  const diagnostics: SkillDiagnostic[] = [];

  if (typeof o.name !== 'string' || o.name.length === 0) {
    diagnostics.push({
      source,
      severity: 'error',
      message: '`name` is required and must be a non-empty string',
    });
    return { skill: null, diagnostics };
  }
  if (typeof o.description !== 'string' || o.description.length === 0) {
    diagnostics.push({
      source,
      severity: 'error',
      message: '`description` is required and must be a non-empty string',
    });
    return { skill: null, diagnostics };
  }

  const skill: Skill = {
    name: o.name,
    description: o.description,
    body: body.trim(),
    source,
    ...(typeof o.when_to_use === 'string' ? { whenToUse: o.when_to_use } : {}),
    ...(Array.isArray(o['allowed-tools'])
      ? { allowedTools: (o['allowed-tools'] as unknown[]).filter((x): x is string => typeof x === 'string') }
      : {}),
    ...(Array.isArray(o.paths)
      ? { paths: (o.paths as unknown[]).filter((x): x is string => typeof x === 'string') }
      : {}),
    ...(o.always === true ? { always: true } : {}),
    ...(o['disable-model-invocation'] === true ? { disableModelInvocation: true } : {}),
    ...(o['user-invocable'] === true ? { userInvocable: true } : {}),
    ...(typeof o.model === 'string' ? { model: o.model } : {}),
  };

  return { skill, diagnostics };
}

function splitFrontmatter(content: string): { frontmatter: string; body: string } | null {
  // Must start with `---\n` and have a closing `---` on its own line.
  if (!content.startsWith('---\n') && !content.startsWith('---\r\n')) return null;
  const after = content.startsWith('---\r\n') ? content.slice(5) : content.slice(4);
  const closeRe = /\n---\s*(\n|\r\n|$)/;
  const m = closeRe.exec(after);
  if (!m) return null;
  const frontmatter = after.slice(0, m.index);
  const body = after.slice(m.index + m[0].length);
  return { frontmatter, body };
}
