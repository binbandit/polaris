import { test, expect } from 'bun:test';
import { parseSkillFile } from '@/skills/parse.ts';

test('SK1 — parseSkillFile reads frontmatter + body', () => {
  const content = `---
name: code-review
description: Review code for bugs and improvements
---

When the user asks for a code review, do the following:
1. Read the changed files
2. Surface bugs and improvements
`;
  const r = parseSkillFile(content, 'SKILL.md');
  expect(r.skill).not.toBeNull();
  expect(r.diagnostics).toEqual([]);
  if (r.skill) {
    expect(r.skill.name).toBe('code-review');
    expect(r.skill.description).toBe('Review code for bugs and improvements');
    expect(r.skill.body).toContain('When the user asks for a code review');
  }
});

test('SK2 — missing required `name` yields a diagnostic + null skill', () => {
  const r = parseSkillFile(
    `---
description: oops no name
---

body`,
    'SKILL.md',
  );
  expect(r.skill).toBeNull();
  expect(r.diagnostics.length).toBeGreaterThan(0);
  expect(r.diagnostics[0]?.message).toMatch(/name/i);
});

test('SK2b — missing required `description` yields a diagnostic + null', () => {
  const r = parseSkillFile(
    `---
name: incomplete
---

body`,
    'SKILL.md',
  );
  expect(r.skill).toBeNull();
  expect(r.diagnostics.some((d) => /description/i.test(d.message))).toBe(true);
});

test('SK3 — invalid YAML frontmatter yields a diagnostic + null', () => {
  const r = parseSkillFile(
    `---
name: broken
description: "unclosed quote
---

body`,
    'SKILL.md',
  );
  expect(r.skill).toBeNull();
  expect(r.diagnostics.some((d) => /yaml/i.test(d.message))).toBe(true);
});

test('SK3b — missing frontmatter delimiters yields a diagnostic', () => {
  const r = parseSkillFile('just a markdown file with no frontmatter', 'SKILL.md');
  expect(r.skill).toBeNull();
  expect(r.diagnostics[0]?.message).toMatch(/frontmatter/i);
});

test('SK4 — all Claude-Code frontmatter fields round-trip', () => {
  const r = parseSkillFile(
    `---
name: code-review
description: Review code
when_to_use: When the user asks for a review
allowed-tools:
  - fs.read
  - search.grep
paths:
  - "**/*.ts"
  - "**/*.tsx"
always: true
disable-model-invocation: true
user-invocable: true
model: claude-sonnet-4-6
---

body content`,
    'SKILL.md',
  );
  expect(r.skill).not.toBeNull();
  if (r.skill) {
    expect(r.skill.name).toBe('code-review');
    expect(r.skill.whenToUse).toBe('When the user asks for a review');
    expect(r.skill.allowedTools).toEqual(['fs.read', 'search.grep']);
    expect(r.skill.paths).toEqual(['**/*.ts', '**/*.tsx']);
    expect(r.skill.always).toBe(true);
    expect(r.skill.disableModelInvocation).toBe(true);
    expect(r.skill.userInvocable).toBe(true);
    expect(r.skill.model).toBe('claude-sonnet-4-6');
  }
});
