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
