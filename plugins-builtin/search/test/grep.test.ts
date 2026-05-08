import { test, expect } from 'bun:test';
import { makeHarness } from './helpers.ts';
import searchPlugin from '../src/index.ts';

test('search.grep finds a literal string in a file', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    await Bun.write(`${h.cwd}/notes.md`, 'first line\nthe needle here\nthird line\n');
    await Bun.write(`${h.cwd}/empty.md`, 'no match\n');

    const r = await h.invoke('search.grep', { pattern: 'needle' });

    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      const matches = r.output as Array<{ path: string }>;
      expect(matches.length).toBe(1);
      expect(matches[0]?.path).toBe('notes.md');
    }
  } finally {
    h.cleanup();
  }
});

test('search.grep returns line, column, and snippet per hit', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    await Bun.write(
      `${h.cwd}/file.txt`,
      'header\nfoo bar baz\nlast\n', // 'bar' is at line 2 col 5
    );

    const r = await h.invoke('search.grep', { pattern: 'bar' });

    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      const matches = r.output as Array<{
        path: string;
        line: number;
        column: number;
        snippet: string;
      }>;
      expect(matches.length).toBe(1);
      const m = matches[0];
      expect(m?.path).toBe('file.txt');
      expect(m?.line).toBe(2);
      expect(m?.column).toBe(5);
      expect(m?.snippet).toContain('bar');
    }
  } finally {
    h.cleanup();
  }
});

test('search.grep restricts search to files matching the glob filter', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    await Bun.write(`${h.cwd}/keep.ts`, 'TARGET in ts\n');
    await Bun.write(`${h.cwd}/skip.md`, 'TARGET in md\n');
    await Bun.write(`${h.cwd}/nested/also.ts`, 'TARGET nested\n');

    const r = await h.invoke('search.grep', { pattern: 'TARGET', glob: '**/*.ts' });

    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      const matches = r.output as Array<{ path: string }>;
      const paths = matches.map((m) => m.path).sort();
      expect(paths).toEqual(['keep.ts', 'nested/also.ts']);
    }
  } finally {
    h.cleanup();
  }
});

test('search.grep accepts a regex pattern when regex=true', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    await Bun.write(`${h.cwd}/log.txt`, 'INFO: ok\nERROR: bad\nWARN: meh\nERROR: worse\n');

    const r = await h.invoke('search.grep', { pattern: '^ERROR', regex: true });

    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      const matches = r.output as Array<{ line: number; snippet: string }>;
      expect(matches.length).toBe(2);
      expect(matches[0]?.line).toBe(2);
      expect(matches[1]?.line).toBe(4);
    }
  } finally {
    h.cleanup();
  }
});

test('search.grep reports every match in a file (multiple hits)', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    await Bun.write(`${h.cwd}/x.txt`, 'one foo two\nfoo three\nfour\n');

    const r = await h.invoke('search.grep', { pattern: 'foo' });

    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      const matches = r.output as Array<{ line: number }>;
      expect(matches.length).toBe(2);
      expect(matches[0]?.line).toBe(1);
      expect(matches[1]?.line).toBe(2);
    }
  } finally {
    h.cleanup();
  }
});
