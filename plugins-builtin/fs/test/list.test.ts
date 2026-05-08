import { test, expect } from 'bun:test';
import { makeHarness } from './helpers.ts';
import fsPlugin from '../src/index.ts';

test('F13 — fs.list returns entries from the named directory', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    await Bun.write(`${h.cwd}/a.txt`, '');
    await Bun.write(`${h.cwd}/b.md`, '');
    const r = await h.invoke('fs.list', { path: '.' });
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      const entries = r.output as string[];
      expect(entries).toContain('a.txt');
      expect(entries).toContain('b.md');
    }
  } finally {
    h.cleanup();
  }
});

test('F14 — fs.list with a glob filter restricts results', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    await Bun.write(`${h.cwd}/a.ts`, '');
    await Bun.write(`${h.cwd}/b.md`, '');
    await Bun.write(`${h.cwd}/nested/c.ts`, '');
    const r = await h.invoke('fs.list', { path: '.', glob: '**/*.ts' });
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      const entries = r.output as string[];
      expect(entries).toContain('a.ts');
      expect(entries).toContain('nested/c.ts');
      expect(entries).not.toContain('b.md');
    }
  } finally {
    h.cleanup();
  }
});
