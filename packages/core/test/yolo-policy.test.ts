import { test, expect } from 'bun:test';
import { createMatcher, YOLO_POLICY } from '@/index.ts';

test('Y1 — YOLO_POLICY allows arbitrary tools by default', () => {
  const m = createMatcher(YOLO_POLICY);
  // A tool with no capabilities under default-allow.
  const decision = m.decide({
    tool: 'bash.run',
    capabilities: ['bash:rm', 'process:spawn'],
    inputPreview: { command: 'ls' },
    cwd: '/tmp',
  });
  expect(decision.outcome).toBe('allow');
});

test('Y2 — YOLO_POLICY still denies hard-deny rules (.env, .git)', () => {
  const m = createMatcher(YOLO_POLICY);
  const env = m.decide({
    tool: 'fs.write',
    capabilities: ['fs:write:./.env.local'],
    inputPreview: { path: '.env.local' },
    cwd: '/tmp',
  });
  expect(env.outcome).toBe('deny');
  expect(env.reason).toContain('env');

  const git = m.decide({
    tool: 'fs.write',
    capabilities: ['fs:write:./.git/HEAD'],
    inputPreview: { path: '.git/HEAD' },
    cwd: '/tmp',
  });
  expect(git.outcome).toBe('deny');
});

test('Y2b — YOLO does not bypass tool-name allowlists in user policies via merge', () => {
  // Sanity: if a user explicitly DENIES a capability, YOLO doesn't override it.
  const m = createMatcher({
    ...YOLO_POLICY,
    rules: [
      ...YOLO_POLICY.rules,
      { capability: 'network:**', decision: 'deny', reason: 'air-gapped policy' },
    ],
  });
  const net = m.decide({
    tool: 'fetch',
    capabilities: ['network:api.example.com'],
    inputPreview: {},
    cwd: '/tmp',
  });
  expect(net.outcome).toBe('deny');
  expect(net.reason).toContain('air-gapped');
});
