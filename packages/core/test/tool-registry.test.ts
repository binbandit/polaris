import { test, expect } from 'bun:test';
import { createToolRegistry, type ToolDef } from '../src/index.ts';

const tool = (name: string): ToolDef => ({
  name,
  description: '',
  inputSchema: { type: 'object', additionalProperties: false },
  async execute() {
    return null;
  },
});

test('T1 — register makes the tool retrievable', () => {
  const reg = createToolRegistry();
  reg.register(tool('foo.bar'), 'plugin-a');
  expect(reg.get('foo.bar')?.name).toBe('foo.bar');
  expect(reg.list().length).toBe(1);
});

test('T2 — Disposable from register unregisters', () => {
  const reg = createToolRegistry();
  const sub = reg.register(tool('temp'), 'plugin-a');
  sub[Symbol.dispose]();
  expect(reg.get('temp')).toBeUndefined();
});

test('T3 — invalid tool names are rejected at register time', () => {
  const reg = createToolRegistry();
  expect(() => reg.register(tool('bad name with spaces'), 'p')).toThrow();
  expect(() => reg.register(tool('also/bad'), 'p')).toThrow();
});

test('T4 — unregisterByOwner removes only that owner\'s tools', () => {
  const reg = createToolRegistry();
  reg.register(tool('a.tool'), 'plugin-a');
  reg.register(tool('b.tool'), 'plugin-b');
  reg.register(tool('a.other'), 'plugin-a');
  const removed = reg.unregisterByOwner('plugin-a');
  expect(removed).toBe(2);
  expect(reg.get('a.tool')).toBeUndefined();
  expect(reg.get('a.other')).toBeUndefined();
  expect(reg.get('b.tool')?.name).toBe('b.tool');
});

test('T5 — last-writer-wins on duplicate names (with warning)', () => {
  const reg = createToolRegistry();
  const original = console.warn;
  const warns: string[] = [];
  console.warn = (...args: unknown[]) => warns.push(String(args[0]));
  try {
    reg.register({ ...tool('dup'), description: 'first' }, 'a');
    reg.register({ ...tool('dup'), description: 'second' }, 'b');
    expect(reg.get('dup')?.description).toBe('second');
    expect(warns.some((w) => w.includes('overridden'))).toBe(true);
  } finally {
    console.warn = original;
  }
});

test('T6 — snapshot returns a filtered view', () => {
  const reg = createToolRegistry();
  reg.register(tool('a.read'), 'p');
  reg.register(tool('a.write'), 'p');
  reg.register(tool('b.run'), 'p');
  const aOnly = reg.snapshot((t) => t.name.startsWith('a.'));
  expect(aOnly.length).toBe(2);
});
