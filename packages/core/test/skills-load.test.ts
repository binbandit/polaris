import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { loadSkillsDir } from '@/skills/load.ts';

/**
 * Each test gets its own temp project root AND its own temp home dir,
 * so the user's real ~/.agents/skills can't contaminate the test results.
 */
function withTmp<T>(fn: (root: string, home: string) => T): T {
  const root = mkdtempSync(`${tmpdir()}/polaris-skills-root-`);
  const home = mkdtempSync(`${tmpdir()}/polaris-skills-home-`);
  try {
    return fn(root, home);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}

function writeSkill(base: string, dir: string, name: string, body: string) {
  const skillDir = resolve(base, dir, name);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(resolve(skillDir, 'SKILL.md'), body);
}

const VALID = `---
name: NAME
description: a skill
---

body`;

test('SK5 — loadSkillsDir walks .polaris/skills and .claude/skills', () => {
  withTmp((root, home) => {
    writeSkill(root, '.polaris/skills', 'a', VALID.replace('NAME', 'a'));
    writeSkill(root, '.claude/skills', 'b', VALID.replace('NAME', 'b'));
    const r = loadSkillsDir(root, { homeDir: home });
    expect(r.diagnostics).toEqual([]);
    expect(r.skills.map((s) => s.name).sort()).toEqual(['a', 'b']);
  });
});

test('SK5b — missing all directories returns empty without diagnostics', () => {
  withTmp((root, home) => {
    const r = loadSkillsDir(root, { homeDir: home });
    expect(r.skills).toEqual([]);
    expect(r.diagnostics).toEqual([]);
  });
});

test('SK6 — one malformed SKILL.md does not block the rest', () => {
  withTmp((root, home) => {
    writeSkill(root, '.polaris/skills', 'good', VALID.replace('NAME', 'good'));
    writeSkill(root, '.polaris/skills', 'bad', 'not even close to valid');
    writeSkill(root, '.polaris/skills', 'also-good', VALID.replace('NAME', 'also-good'));
    const r = loadSkillsDir(root, { homeDir: home });
    expect(r.skills.map((s) => s.name).sort()).toEqual(['also-good', 'good']);
    expect(r.diagnostics.length).toBeGreaterThan(0);
    expect(r.diagnostics.some((d) => d.source.includes('bad'))).toBe(true);
  });
});

test('SK6b — duplicate skill name across project dirs: first wins, second warns', () => {
  withTmp((root, home) => {
    writeSkill(root, '.polaris/skills', 'shared', VALID.replace('NAME', 'shared'));
    writeSkill(root, '.claude/skills', 'shared', VALID.replace('NAME', 'shared'));
    const r = loadSkillsDir(root, { homeDir: home });
    expect(r.skills.length).toBe(1);
    expect(r.skills[0]?.source).toContain('.polaris/skills');
    expect(r.diagnostics.some((d) => d.severity === 'warn')).toBe(true);
  });
});

test('SK6c — ~/.agents/skills is loaded (cross-harness convention)', () => {
  withTmp((root, home) => {
    writeSkill(home, '.agents/skills', 'shared-skill', VALID.replace('NAME', 'shared-skill'));
    const r = loadSkillsDir(root, { homeDir: home });
    expect(r.skills.map((s) => s.name)).toEqual(['shared-skill']);
    // Source path uses ~/ prefix for user-global dirs.
    expect(r.skills[0]?.source.startsWith('~/')).toBe(true);
  });
});

test('SK6d — project-local skill overrides ~/.agents skill of the same name', () => {
  withTmp((root, home) => {
    writeSkill(home, '.agents/skills', 'override-me', VALID.replace('NAME', 'override-me'));
    writeSkill(root, '.polaris/skills', 'override-me', VALID.replace('NAME', 'override-me'));
    const r = loadSkillsDir(root, { homeDir: home });
    expect(r.skills.length).toBe(1);
    expect(r.skills[0]?.source).toContain('.polaris/skills');
    expect(r.skills[0]?.source).not.toContain('~/');
    expect(r.diagnostics.some((d) => d.severity === 'warn')).toBe(true);
  });
});

test('SK6e — ~/.claude/skills + ~/.polaris/skills also loaded', () => {
  withTmp((root, home) => {
    writeSkill(home, '.claude/skills', 'claude-user', VALID.replace('NAME', 'claude-user'));
    writeSkill(home, '.polaris/skills', 'polaris-user', VALID.replace('NAME', 'polaris-user'));
    const r = loadSkillsDir(root, { homeDir: home });
    expect(r.skills.map((s) => s.name).sort()).toEqual(['claude-user', 'polaris-user']);
  });
});
