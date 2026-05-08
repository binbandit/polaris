import { test, expect } from 'bun:test';
import { makeHarness } from './helpers.ts';
import fsPlugin from '../src/index.ts';

test('F1 — fs.read returns the full file contents', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    await Bun.write(`${h.cwd}/note.md`, 'line1\nline2\nline3\n');
    const r = await h.invoke('fs.read', { path: 'note.md' });
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      expect(r.output).toBe('line1\nline2\nline3\n');
    }
  } finally {
    h.cleanup();
  }
});

test('F2 — fs.read with offset+limit returns a line slice', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    await Bun.write(`${h.cwd}/big.txt`, 'a\nb\nc\nd\ne\n');
    const r = await h.invoke('fs.read', { path: 'big.txt', offset: 2, limit: 2 });
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      expect(r.output).toBe('b\nc');
    }
  } finally {
    h.cleanup();
  }
});

test('F3 — fs.read errors on a missing file', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    const r = await h.invoke('fs.read', { path: 'does-not-exist.txt' });
    expect(r.status).toBe('error');
    if (r.status === 'error') {
      expect(r.error.message).toMatch(/no such file/i);
    }
  } finally {
    h.cleanup();
  }
});

test('F4 — fs.read rejects absolute paths', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    const r = await h.invoke('fs.read', { path: '/etc/passwd' });
    expect(r.status).toBe('error');
    if (r.status === 'error') {
      expect(r.error.message).toMatch(/absolute/i);
    }
  } finally {
    h.cleanup();
  }
});

test('F5 — fs.read rejects paths escaping the project root', async () => {
  const h = await makeHarness(fsPlugin);
  try {
    const r = await h.invoke('fs.read', { path: '../escape.txt' });
    expect(r.status).toBe('error');
    if (r.status === 'error') {
      expect(r.error.message).toMatch(/escape|outside|root/i);
    }
  } finally {
    h.cleanup();
  }
});
