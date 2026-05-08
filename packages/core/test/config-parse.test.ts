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
