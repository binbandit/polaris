import { test, expect } from 'bun:test';
import { compileGlob, globMatch } from '../src/glob.ts';

test('G1 — bare literal matches itself only', () => {
  const m = compileGlob('foo.ts');
  expect(m('foo.ts')).toBe(true);
  expect(m('bar.ts')).toBe(false);
  expect(m('foo.ts.bak')).toBe(false);
});

test('G2 — `*` matches within a single segment but not across separators', () => {
  expect(globMatch('*.ts', 'foo.ts')).toBe(true);
  expect(globMatch('*.ts', 'a/foo.ts')).toBe(false);
});

test('G3 — `**` matches across separators', () => {
  expect(globMatch('**/*.ts', 'a/foo.ts')).toBe(true);
  expect(globMatch('**/*.ts', 'a/b/c/foo.ts')).toBe(true);
  expect(globMatch('**', 'anything/at/all.ts')).toBe(true);
});

test('G4 — pattern is anchored on both ends', () => {
  expect(globMatch('foo', 'foo')).toBe(true);
  expect(globMatch('foo', 'foobar')).toBe(false);
  expect(globMatch('foo', 'prefoo')).toBe(false);
});

test('G5 — regex metacharacters in the pattern are escaped', () => {
  expect(globMatch('a.b', 'a.b')).toBe(true);
  expect(globMatch('a.b', 'aXb')).toBe(false);
  expect(globMatch('(x)+', '(x)+')).toBe(true);
});

test('G6 — custom separators: `*` does not cross any of them', () => {
  // Capability strings use `:` and `/` as separators.
  const m = compileGlob('fs:read:*', { separators: ':/' });
  expect(m('fs:read:foo.ts')).toBe(true);
  expect(m('fs:read:a/b.ts')).toBe(false);
  expect(m('fs:read:a:b')).toBe(false);
});

test('G7 — `**` still crosses everything regardless of custom separators', () => {
  const m = compileGlob('fs:read:**', { separators: ':/' });
  expect(m('fs:read:a/b/c.ts')).toBe(true);
});
