import { test, expect } from 'bun:test';
import { makeHarness } from './helpers.ts';
import fsPlugin from '../src/index.ts';

test('F9 — fs.edit replaces a unique occurrence', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    await Bun.write(`${h.cwd}/code.ts`, 'const value = OLD\n');
    const r = await h.invoke('fs.edit', {
      path: 'code.ts',
      oldText: 'OLD',
      newText: 'NEW',
    });
    expect(r.status).toBe('ok');
    expect(await Bun.file(`${h.cwd}/code.ts`).text()).toBe('const value = NEW\n');
  } finally {
    h.cleanup();
  }
});

test('F10 — fs.edit errors when oldText is not found', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    await Bun.write(`${h.cwd}/x.txt`, 'no match here');
    const r = await h.invoke('fs.edit', {
      path: 'x.txt',
      oldText: 'MISSING',
      newText: 'X',
    });
    expect(r.status).toBe('error');
    if (r.status === 'error') {
      expect(r.error.message).toMatch(/not found/i);
    }
  } finally {
    h.cleanup();
  }
});

test('F11 — fs.edit errors when oldText is not unique (without replaceAll)', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    await Bun.write(`${h.cwd}/x.txt`, 'foo bar foo');
    const r = await h.invoke('fs.edit', {
      path: 'x.txt',
      oldText: 'foo',
      newText: 'baz',
    });
    expect(r.status).toBe('error');
    if (r.status === 'error') {
      expect(r.error.message).toMatch(/unique/i);
    }
  } finally {
    h.cleanup();
  }
});

test('F12 — fs.edit replaceAll replaces every occurrence', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    await Bun.write(`${h.cwd}/x.txt`, 'foo bar foo baz foo');
    const r = await h.invoke('fs.edit', {
      path: 'x.txt',
      oldText: 'foo',
      newText: 'X',
      replaceAll: true,
    });
    expect(r.status).toBe('ok');
    expect(await Bun.file(`${h.cwd}/x.txt`).text()).toBe('X bar X baz X');
  } finally {
    h.cleanup();
  }
});
