import { test, expect } from 'bun:test';
import { parseMcpServers } from '../src/config.ts';

test('parseMcpServers — valid stdio entry', () => {
  const r = parseMcpServers({
    github: { command: 'node', args: ['server.js'] },
  });
  expect(r.diagnostics).toEqual([]);
  expect(r.servers.size).toBe(1);
  const cfg = r.servers.get('github');
  expect(cfg).toBeDefined();
  if (cfg && (cfg.type === 'stdio' || cfg.type === undefined)) {
    expect(cfg.command).toBe('node');
  }
});

test('parseMcpServers — http entry inferred from `url`', () => {
  const r = parseMcpServers({
    linear: { url: 'https://mcp.linear.app/sse' },
  });
  expect(r.diagnostics).toEqual([]);
  expect(r.servers.get('linear')?.type).toBe('http');
});

test('parseMcpServers — graceful degradation on one bad entry', () => {
  const r = parseMcpServers({
    good: { command: 'node' },
    bad: { foo: 'bar' }, // no command, no url → diagnostic
    alsoGood: { url: 'http://localhost:3000' },
  });
  // The good and alsoGood entries are loaded.
  expect(r.servers.size).toBe(2);
  expect(r.servers.has('good')).toBe(true);
  expect(r.servers.has('alsoGood')).toBe(true);
  // The bad one produces a diagnostic without poisoning the rest.
  expect(r.diagnostics.length).toBe(1);
  expect(r.diagnostics[0]?.server).toBe('bad');
});

test('parseMcpServers — accepts legacy `serverUrl` (claude-code shim)', () => {
  // Claude Code's `claude mcp add --transport http` historically wrote
  // `serverUrl` instead of `url`; one bad entry there disabled all user
  // MCPs (#39039). We accept both spellings without complaint.
  const r = parseMcpServers({
    foo: { type: 'http', serverUrl: 'http://localhost:3000' },
  });
  expect(r.diagnostics).toEqual([]);
  expect(r.servers.size).toBe(1);
});

test('parseMcpServers — invalid url is per-entry only', () => {
  const r = parseMcpServers({
    good: { command: 'echo' },
    bad: { type: 'http', url: 'not a url' },
  });
  expect(r.servers.has('good')).toBe(true);
  expect(r.servers.has('bad')).toBe(false);
  expect(r.diagnostics.find((d) => d.server === 'bad')).toBeDefined();
});
