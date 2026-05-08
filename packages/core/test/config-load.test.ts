import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { loadConfigFile, loadProjectConfig } from '../src/config/load.ts';
import { configToEngineOptions } from '../src/config/apply.ts';
import type { PolarisConfig } from '../src/config/schema.ts';

function withTmp<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(`${tmpdir()}/polaris-config-`);
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('K8 — loadConfigFile: missing file returns empty config without diagnostics', () => {
  withTmp((dir) => {
    const r = loadConfigFile(resolve(dir, 'absent.json'));
    expect(r.diagnostics).toEqual([]);
    expect(r.config.defaults).toEqual({});
  });
});

test('K8 — loadConfigFile: bad JSON yields a diagnostic', () => {
  withTmp((dir) => {
    const path = resolve(dir, 'broken.json');
    writeFileSync(path, '{ not valid json');
    const r = loadConfigFile(path);
    expect(r.diagnostics.length).toBe(1);
    expect(r.diagnostics[0]?.severity).toBe('error');
  });
});

test('K8 — loadConfigFile: valid file is parsed', () => {
  withTmp((dir) => {
    const path = resolve(dir, 'config.json');
    writeFileSync(path, JSON.stringify({ defaults: { provider: 'anthropic' } }));
    const r = loadConfigFile(path);
    expect(r.diagnostics).toEqual([]);
    expect(r.config.defaults.provider).toBe('anthropic');
  });
});

test('K8 — loadProjectConfig: looks at <root>/.polaris/config.json', () => {
  withTmp((dir) => {
    const polarisDir = resolve(dir, '.polaris');
    writeFileSync(`${dir}/.polaris-keep`, ''); // ensure parent exists
    // Make .polaris/ then write the config.
    require('node:fs').mkdirSync(polarisDir, { recursive: true });
    writeFileSync(
      resolve(polarisDir, 'config.json'),
      JSON.stringify({ defaults: { model: 'claude-sonnet-4-6' } }),
    );
    const r = loadProjectConfig(dir);
    expect(r.config.defaults.model).toBe('claude-sonnet-4-6');
  });
});

test('K9 — configToEngineOptions extracts permissions only', () => {
  const cfg: PolarisConfig = {
    defaults: { provider: 'anthropic', model: 'claude-sonnet-4-6' },
    permissions: { default: 'deny', rules: [{ capability: 'fs:read:**', decision: 'allow' }] },
    mcpServers: {},
    hooks: [],
  };
  const opts = configToEngineOptions(cfg);
  expect(opts.policy?.default).toBe('deny');
  expect(opts.policy?.rules.length).toBe(1);
  // Things the Engine doesn't consume don't leak through.
  expect(Object.keys(opts).sort()).toEqual(['policy']);
});

test('K9 — configToEngineOptions returns empty when no permissions set', () => {
  const cfg: PolarisConfig = { defaults: {}, mcpServers: {}, hooks: [] };
  const opts = configToEngineOptions(cfg);
  expect(opts).toEqual({});
});
