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

test('K2c — defaults: wrong types produce a diagnostic, the field drops', () => {
  const r = parseConfig({ defaults: { provider: 'anthropic', model: 42 } });
  expect(r.diagnostics.some((d) => d.section === 'defaults')).toBe(true);
  expect(r.config.defaults.provider).toBe('anthropic');
  expect(r.config.defaults.model).toBeUndefined();
});
