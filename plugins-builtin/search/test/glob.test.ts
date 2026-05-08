import { test, expect } from 'bun:test';
import { makeHarness } from './helpers.ts';
import searchPlugin from '../src/index.ts';

test('search.glob finds files matching pattern', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    await Bun.write(`${h.cwd}/foo.ts`, '// hi');
    await Bun.write(`${h.cwd}/bar.md`, '# hi');

    const r = await h.invoke('search.glob', { pattern: '*.ts' });

    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      expect(r.output).toEqual(['foo.ts']);
    }
  } finally {
    h.cleanup();
  }
});

test('search.glob honors patterns from .gitignore', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    await Bun.write(`${h.cwd}/.gitignore`, 'dist/\n*.log\nbuild\n');
    await Bun.write(`${h.cwd}/keep.ts`, '');
    await Bun.write(`${h.cwd}/dist/out.ts`, '');
    await Bun.write(`${h.cwd}/server.log`, '');
    await Bun.write(`${h.cwd}/build/x.ts`, '');

    const r = await h.invoke('search.glob', { pattern: '**/*' });

    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      const paths = r.output as string[];
      expect(paths).toContain('keep.ts');
      // Negative assertions — these patterns from .gitignore must be honored.
      expect(paths.some((p) => p.startsWith('dist/'))).toBe(false);
      expect(paths.some((p) => p.endsWith('.log'))).toBe(false);
      expect(paths.some((p) => p.startsWith('build/'))).toBe(false);
    }
  } finally {
    h.cleanup();
  }
});

test('search.glob returns project-relative paths only', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    await Bun.write(`${h.cwd}/a/b/deep.ts`, '');

    const r = await h.invoke('search.glob', { pattern: '**/*.ts' });

    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      const paths = r.output as string[];
      expect(paths).toContain('a/b/deep.ts');
      // No absolute paths.
      expect(paths.every((p) => !p.startsWith('/'))).toBe(true);
      // No `.` prefix or root leakage.
      expect(paths.every((p) => !p.startsWith('./') && !p.startsWith('../'))).toBe(true);
    }
  } finally {
    h.cleanup();
  }
});

test('search.glob ignores node_modules by default', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    await Bun.write(`${h.cwd}/foo.ts`, '');
    await Bun.write(`${h.cwd}/node_modules/lib/dep.ts`, '');

    const r = await h.invoke('search.glob', { pattern: '**/*.ts' });

    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      const paths = r.output as string[];
      expect(paths).toContain('foo.ts');
      expect(paths.some((p) => p.includes('node_modules'))).toBe(false);
    }
  } finally {
    h.cleanup();
  }
});

test('search.glob rejects absolute patterns', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    const r = await h.invoke('search.glob', { pattern: '/etc/**/*' });
    expect(r.status).toBe('error');
    if (r.status === 'error') {
      expect(r.error.message).toMatch(/absolute|sandbox|escape/i);
    }
  } finally {
    h.cleanup();
  }
});

test('search.glob rejects patterns escaping the project root', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    const r = await h.invoke('search.glob', { pattern: '../**' });
    expect(r.status).toBe('error');
    if (r.status === 'error') {
      expect(r.error.message).toMatch(/escape|sandbox|absolute|outside/i);
    }
  } finally {
    h.cleanup();
  }
});

test('search.grep rejects glob filter that escapes the project root', async () => {
  const h = await makeHarness(searchPlugin);
  try {
    const r = await h.invoke('search.grep', { pattern: 'x', glob: '../*' });
    expect(r.status).toBe('error');
    if (r.status === 'error') {
      expect(r.error.message).toMatch(/escape|sandbox|absolute|outside/i);
    }
  } finally {
    h.cleanup();
  }
});
