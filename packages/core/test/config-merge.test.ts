import { test, expect } from 'bun:test';
import { mergeConfigs } from '../src/config/merge.ts';
import type { PolarisConfig } from '../src/config/schema.ts';

const empty = (): PolarisConfig => ({ defaults: {}, mcpServers: {}, hooks: [] });

test('K7 — defaults: later layer wins per-field', () => {
  const a: PolarisConfig = { ...empty(), defaults: { provider: 'anthropic', model: 'claude-sonnet-4-6' } };
  const b: PolarisConfig = { ...empty(), defaults: { provider: 'openai' } };
  const merged = mergeConfigs(a, b);
  expect(merged.defaults.provider).toBe('openai');
  expect(merged.defaults.model).toBe('claude-sonnet-4-6');
});

test('K7 — mcpServers: later layer wins per-id', () => {
  const a: PolarisConfig = { ...empty(), mcpServers: { foo: { command: 'a' } } };
  const b: PolarisConfig = { ...empty(), mcpServers: { foo: { command: 'b' }, bar: { command: 'c' } } };
  const merged = mergeConfigs(a, b);
  expect((merged.mcpServers.foo as { command?: string }).command).toBe('b');
  expect((merged.mcpServers.bar as { command?: string }).command).toBe('c');
});

test('K7 — hooks: every layer concatenated', () => {
  const a: PolarisConfig = {
    ...empty(),
    hooks: [{ event: 'tool.before', command: 'a' }],
  };
  const b: PolarisConfig = {
    ...empty(),
    hooks: [{ event: 'tool.after', command: 'b' }],
  };
  const merged = mergeConfigs(a, b);
  expect(merged.hooks.length).toBe(2);
});

test('K7 — permissions: most-restrictive default wins, rules concatenated', () => {
  const a: PolarisConfig = {
    ...empty(),
    permissions: {
      default: 'allow',
      rules: [{ capability: 'fs:read:**', decision: 'allow' }],
    },
  };
  const b: PolarisConfig = {
    ...empty(),
    permissions: {
      default: 'deny',
      rules: [{ capability: 'fs:write:**/.env*', decision: 'deny' }],
    },
  };
  const merged = mergeConfigs(a, b);
  expect(merged.permissions?.default).toBe('deny'); // most restrictive
  expect(merged.permissions?.rules.length).toBe(2);
});

test('K7 — empty input returns empty', () => {
  const merged = mergeConfigs();
  expect(merged.defaults).toEqual({});
  expect(merged.hooks).toEqual([]);
});
