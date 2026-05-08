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
