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
