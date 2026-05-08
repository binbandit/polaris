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

test('K6 — one bad section never blocks the others', () => {
  const r = parseConfig({
    defaults: { provider: 'anthropic' },
    permissions: 'this is wrong shape',
    mcpServers: { good: { command: 'node' } },
    hooks: [{ event: 'tool.before', command: 'echo' }],
  });
  // Permissions is gone, but everything else loaded.
  expect(r.config.defaults.provider).toBe('anthropic');
  expect(r.config.permissions).toBeUndefined();
  expect(r.config.mcpServers.good).toBeDefined();
  expect(r.config.hooks.length).toBe(1);
  expect(r.diagnostics.some((d) => d.section === 'permissions')).toBe(true);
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

test('K4 — mcpServers section: stdio entry round-trips', () => {
  const r = parseConfig({
    mcpServers: {
      github: { command: 'node', args: ['server.js'], env: { GITHUB_TOKEN: 'x' } },
    },
  });
  expect(r.diagnostics).toEqual([]);
  expect(r.config.mcpServers.github).toBeDefined();
  const cfg = r.config.mcpServers.github as { command?: string; args?: string[] };
  expect(cfg.command).toBe('node');
  expect(cfg.args).toEqual(['server.js']);
});

test('K4b — mcpServers: bad entry drops with diagnostic, others survive', () => {
  const r = parseConfig({
    mcpServers: {
      good: { command: 'node' },
      bad: { foo: 'no command or url here' },
    },
  });
  expect(r.config.mcpServers.good).toBeDefined();
  expect(r.config.mcpServers.bad).toBeUndefined();
  expect(r.diagnostics.some((d) => d.section.startsWith('mcpServers'))).toBe(true);
});

test('K4c — mcpServers: http entry inferred from `url`', () => {
  const r = parseConfig({
    mcpServers: { linear: { url: 'https://mcp.linear.app/sse' } },
  });
  expect(r.diagnostics).toEqual([]);
  const cfg = r.config.mcpServers.linear as { type?: string; url?: string };
  expect(cfg.type).toBe('http');
  expect(cfg.url).toBe('https://mcp.linear.app/sse');
});

test('K5 — hooks section: declarative entries round-trip', () => {
  const r = parseConfig({
    hooks: [
      { event: 'tool.before', command: './scripts/log-tool.sh', toolMatch: 'fs.*' },
      { event: 'session.end', command: 'echo done' },
    ],
  });
  expect(r.diagnostics).toEqual([]);
  expect(r.config.hooks.length).toBe(2);
  expect(r.config.hooks[0]?.event).toBe('tool.before');
  expect(r.config.hooks[0]?.toolMatch).toBe('fs.*');
});

test('K5b — hooks: bad entry drops, others survive', () => {
  const r = parseConfig({
    hooks: [
      { event: 'tool.before', command: 'echo a' },
      { event: 'invalid.event', command: 'noop' },
      { event: 'tool.after' /* missing command */ },
      { event: 'session.start', command: 'echo c' },
    ],
  });
  expect(r.config.hooks.length).toBe(2);
  expect(r.diagnostics.length).toBeGreaterThanOrEqual(2);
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
