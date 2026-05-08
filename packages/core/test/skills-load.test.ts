import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { loadSkillsDir } from '@/skills/load.ts';

function withTmp<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(`${tmpdir()}/polaris-skills-`);
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeSkill(root: string, base: string, name: string, body: string) {
  const dir = resolve(root, base, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, 'SKILL.md'), body);
}

const VALID = `---
name: NAME
description: a skill
---

body`;

test('SK5 — loadSkillsDir walks .polaris/skills and .claude/skills', () => {
  withTmp((root) => {
    writeSkill(root, '.polaris/skills', 'a', VALID.replace('NAME', 'a'));
    writeSkill(root, '.claude/skills', 'b', VALID.replace('NAME', 'b'));
    const r = loadSkillsDir(root);
    expect(r.diagnostics).toEqual([]);
    expect(r.skills.map((s) => s.name).sort()).toEqual(['a', 'b']);
  });
});

test('SK5b — missing both directories returns empty without diagnostics', () => {
  withTmp((root) => {
    const r = loadSkillsDir(root);
    expect(r.skills).toEqual([]);
    expect(r.diagnostics).toEqual([]);
  });
});

test('SK6 — one malformed SKILL.md does not block the rest', () => {
  withTmp((root) => {
    writeSkill(root, '.polaris/skills', 'good', VALID.replace('NAME', 'good'));
    writeSkill(root, '.polaris/skills', 'bad', 'not even close to valid');
    writeSkill(root, '.polaris/skills', 'also-good', VALID.replace('NAME', 'also-good'));
    const r = loadSkillsDir(root);
    expect(r.skills.map((s) => s.name).sort()).toEqual(['also-good', 'good']);
    expect(r.diagnostics.length).toBeGreaterThan(0);
    expect(r.diagnostics.some((d) => d.source.includes('bad'))).toBe(true);
  });
});

test('SK6b — duplicate skill name across directories: first wins, second warns', () => {
  withTmp((root) => {
    writeSkill(root, '.polaris/skills', 'shared', VALID.replace('NAME', 'shared'));
    writeSkill(root, '.claude/skills', 'shared', VALID.replace('NAME', 'shared'));
    const r = loadSkillsDir(root);
    expect(r.skills.length).toBe(1);
    expect(r.skills[0]?.source).toContain('.polaris/skills');
    expect(r.diagnostics.some((d) => d.severity === 'warn')).toBe(true);
  });
});
