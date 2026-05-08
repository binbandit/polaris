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
