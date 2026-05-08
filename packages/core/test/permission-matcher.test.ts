import { test, expect } from 'bun:test';
import {
  createMatcher,
  mergePolicies,
  isCapabilityMatch,
  type PermissionPolicy,
} from '../src/index.ts';

const baseReq = (caps: readonly string[], tool = 'foo.bar') => ({
  tool,
  capabilities: caps,
  inputPreview: undefined,
  cwd: '/tmp',
});

test('P1 — empty policy returns the default decision', () => {
  const policy: PermissionPolicy = { default: 'allow', rules: [] };
  const m = createMatcher(policy);
  expect(m.decide(baseReq(['fs:read:foo'])).outcome).toBe('allow');

  const denyDefault = createMatcher({ default: 'deny', rules: [] });
  expect(denyDefault.decide(baseReq(['fs:read:foo'])).outcome).toBe('deny');
});

test('P2 — matching allow rule returns allow', () => {
  const m = createMatcher({
    default: 'deny',
    rules: [{ capability: 'fs:read:**', decision: 'allow' }],
  });
  const d = m.decide(baseReq(['fs:read:src/foo.ts']));
  expect(d.outcome).toBe('allow');
  expect(d.source).toBe('rule');
});

test('P3 — matching deny rule returns deny', () => {
  const m = createMatcher({
    default: 'allow',
    rules: [{ capability: 'fs:write:**/.env*', decision: 'deny', reason: 'no env writes' }],
  });
  const d = m.decide(baseReq(['fs:write:./.env.local']));
  expect(d.outcome).toBe('deny');
  expect(d.reason).toContain('no env writes');
});

test('P4 — deny trumps allow when both match', () => {
  const m = createMatcher({
    default: 'deny',
    rules: [
      { capability: 'fs:write:**', decision: 'allow' },
      { capability: 'fs:write:**/.env*', decision: 'deny', reason: 'no env writes' },
    ],
  });
  const d = m.decide(baseReq(['fs:write:./.env.local']));
  expect(d.outcome).toBe('deny');
});

test('P5 — `**` glob matches across path separators', () => {
  expect(isCapabilityMatch('fs:read:**', 'fs:read:a/b/c.ts')).toBe(true);
  expect(isCapabilityMatch('fs:**', 'fs:list:a/b/c')).toBe(true);
});

test('P6 — single `*` does not cross path separators', () => {
  expect(isCapabilityMatch('fs:read:*', 'fs:read:foo.ts')).toBe(true);
  expect(isCapabilityMatch('fs:read:*', 'fs:read:a/b.ts')).toBe(false);
});

test('P7 — tool name filter restricts which rules apply', () => {
  const m = createMatcher({
    default: 'deny',
    rules: [{ capability: '**', tool: 'github.*', decision: 'allow' }],
  });
  expect(m.decide(baseReq(['anything'], 'github.list_issues')).outcome).toBe('allow');
  expect(m.decide(baseReq(['anything'], 'fs.read')).outcome).toBe('deny');
});

test('P8 — `ask` decision returns deny with reason=must-ask', () => {
  const m = createMatcher({
    default: 'deny',
    rules: [{ capability: 'bash:*', decision: 'ask' }],
  });
  const d = m.decide(baseReq(['bash:rm']));
  expect(d.outcome).toBe('deny');
  expect(d.reason).toBe('must-ask');
});

test('P9 — mergePolicies picks the most-restrictive default', () => {
  const merged = mergePolicies(
    { default: 'allow', rules: [] },
    { default: 'ask', rules: [] },
    { default: 'deny', rules: [] },
  );
  expect(merged.default).toBe('deny');

  const askWins = mergePolicies(
    { default: 'allow', rules: [] },
    { default: 'ask', rules: [] },
  );
  expect(askWins.default).toBe('ask');
});

test('P10 — mergePolicies preserves all rules from every layer', () => {
  const a: PermissionPolicy = {
    default: 'deny',
    rules: [{ capability: 'fs:read:**', decision: 'allow' }],
  };
  const b: PermissionPolicy = {
    default: 'deny',
    rules: [{ capability: 'fs:write:**/.env*', decision: 'deny' }],
  };
  const merged = mergePolicies(a, b);
  expect(merged.rules.length).toBe(2);
  expect(merged.rules.some((r) => r.capability === 'fs:read:**')).toBe(true);
  expect(merged.rules.some((r) => r.capability === 'fs:write:**/.env*')).toBe(true);
});
