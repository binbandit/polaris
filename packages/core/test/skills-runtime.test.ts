import { test, expect } from 'bun:test';
import { createSkillRegistry } from '@/skills/registry.ts';
import { selectActiveSkills } from '@/skills/activate.ts';
import { composeSystemPrompt } from '@/skills/compose.ts';
import type { Skill } from '@/skills/schema.ts';

const skill = (name: string, partial: Partial<Skill> = {}): Skill => ({
  name,
  description: `${name} description`,
  body: `body of ${name}`,
  source: `${name}/SKILL.md`,
  ...partial,
});

test('SK7 — registry registers, retrieves, lists, and yanks-by-owner', () => {
  const reg = createSkillRegistry();
  reg.register(skill('a'), 'fs');
  reg.register(skill('b'), 'fs');
  reg.register(skill('c'), 'plugin-x');

  expect(reg.list().length).toBe(3);
  expect(reg.get('a')?.name).toBe('a');
  expect(reg.unregisterByOwner('fs')).toBe(2);
  expect(reg.list().map((s) => s.name)).toEqual(['c']);
});

test('SK8 — selectActiveSkills: `always: true` skills are always active', () => {
  const skills = [skill('hello', { always: true }), skill('inactive')];
  const active = selectActiveSkills(skills);
  expect(active.map((s) => s.name)).toEqual(['hello']);
});

test('SK8b — invoked skills (via /name) are active even without always', () => {
  const skills = [skill('foo'), skill('bar')];
  const active = selectActiveSkills(skills, { invoked: ['bar'] });
  expect(active.map((s) => s.name)).toEqual(['bar']);
});

test('SK9 — `paths` glob activates when a project file matches', () => {
  const skills = [
    skill('ts-only', { paths: ['**/*.ts'] }),
    skill('rs-only', { paths: ['**/*.rs'] }),
  ];
  const active = selectActiveSkills(skills, {
    projectFiles: ['src/index.ts', 'README.md'],
  });
  expect(active.map((s) => s.name)).toEqual(['ts-only']);
});

test('SK10 — composeSystemPrompt concatenates base + active bodies', () => {
  const out = composeSystemPrompt('You are a helpful assistant.', {
    active: [skill('greet'), skill('explain')],
  });
  expect(out).toContain('You are a helpful assistant.');
  expect(out).toContain('<skill name="greet">');
  expect(out).toContain('body of greet');
  expect(out).toContain('<skill name="explain">');
  expect(out).toContain('body of explain');
});

test('SK10b — composeSystemPrompt indexes available-but-inactive skills', () => {
  const out = composeSystemPrompt(undefined, {
    active: [skill('active', { always: true })],
    available: [
      skill('active', { always: true }),
      skill('latent'),
      skill('hidden', { disableModelInvocation: true }),
    ],
  });
  // Active skill body is present.
  expect(out).toContain('<skill name="active">');
  // Inactive index lists the latent skill.
  expect(out).toContain('<available-skills>');
  expect(out).toContain('- latent:');
  // Hidden skills (disable-model-invocation) are not listed.
  expect(out).not.toContain('- hidden:');
  // The active skill is not double-listed in the index.
  expect(out).not.toContain('- active:');
});

test('SK10c — empty active + no base returns empty string', () => {
  const out = composeSystemPrompt(undefined, { active: [] });
  expect(out).toBe('');
});
