import { test, expect } from 'bun:test';
import { makeHarness } from './helpers.ts';
import fsPlugin from '../src/index.ts';

test('F6 — fs.write creates a new file', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    const r = await h.invoke('fs.write', { path: 'new.txt', content: 'hello' });
    expect(r.status).toBe('ok');
    expect(await Bun.file(`${h.cwd}/new.txt`).text()).toBe('hello');
  } finally {
    h.cleanup();
  }
});

test('F7 — fs.write overwrites an existing file', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    await Bun.write(`${h.cwd}/x.txt`, 'before');
    await h.invoke('fs.write', { path: 'x.txt', content: 'after' });
    expect(await Bun.file(`${h.cwd}/x.txt`).text()).toBe('after');
  } finally {
    h.cleanup();
  }
});

test('F8 — fs.write rejects absolute and ..-escaping paths', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    const a = await h.invoke('fs.write', { path: '/etc/x', content: '' });
    expect(a.status).toBe('error');
    const b = await h.invoke('fs.write', { path: '../oops', content: '' });
    expect(b.status).toBe('error');
  } finally {
    h.cleanup();
  }
});
