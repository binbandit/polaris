import { test, expect } from 'bun:test';
import { parseConfig } from '../src/config/parse.ts';

test('K1 — parseConfig({}) returns the empty/default ParsedConfig', () => {
  const r = parseConfig({});
  expect(r.diagnostics).toEqual([]);
  expect(r.config.defaults).toEqual({});
  expect(r.config.permissions).toBeUndefined();
  expect(r.config.mcpServers).toEqual({});
  expect(r.config.hooks).toEqual([]);
});

test('K2 — defaults section round-trips provider, model, systemPrompt', () => {
  const r = parseConfig({
    defaults: {
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      systemPrompt: 'you are a helpful agent',
    },
  });
  expect(r.diagnostics).toEqual([]);
  expect(r.config.defaults).toEqual({
    provider: 'anthropic',
    model: 'claude-sonnet-4-6',
    systemPrompt: 'you are a helpful agent',
  });
});

test('K2b — defaults: extra fields are ignored (forward-compat)', () => {
  const r = parseConfig({ defaults: { provider: 'openai', wackyExtra: 7 } });
  expect(r.config.defaults.provider).toBe('openai');
});

test('K3 — permissions section: default + rules round-trip', () => {
  const r = parseConfig({
    permissions: {
      default: 'ask',
      rules: [
        { capability: 'fs:read:**', decision: 'allow' },
        { capability: 'bash:*', decision: 'ask', reason: 'always confirm shell' },
      ],
    },
  });
  expect(r.diagnostics).toEqual([]);
  expect(r.config.permissions?.default).toBe('ask');
  expect(r.config.permissions?.rules.length).toBe(2);
  expect(r.config.permissions?.rules[0]?.capability).toBe('fs:read:**');
});

test('K3b — permissions: bad rule entry drops with diagnostic, others survive', () => {
  const r = parseConfig({
    permissions: {
      default: 'deny',
      rules: [
        { capability: 'fs:read:**', decision: 'allow' },
        { capability: 'bash:*' /* missing decision */ },
        { capability: 'fs:write:**/.env*', decision: 'deny' },
      ],
    },
  });
  expect(r.diagnostics.some((d) => d.section === 'permissions.rules[1]')).toBe(true);
  expect(r.config.permissions?.rules.length).toBe(2);
});

test('K3c — permissions: invalid `default` falls back with diagnostic', () => {
  const r = parseConfig({ permissions: { default: 'bogus', rules: [] } });
  expect(r.diagnostics.some((d) => d.section === 'permissions')).toBe(true);
  // Section is dropped entirely (DEFAULT_POLICY applies at runtime).
  expect(r.config.permissions).toBeUndefined();
});

test('K2c — defaults: wrong types produce a diagnostic, the field drops', () => {
  const r = parseConfig({ defaults: { provider: 'anthropic', model: 42 } });
  expect(r.diagnostics.some((d) => d.section === 'defaults')).toBe(true);
  expect(r.config.defaults.provider).toBe('anthropic');
  expect(r.config.defaults.model).toBeUndefined();
});
