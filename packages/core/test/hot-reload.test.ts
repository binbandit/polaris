import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createEngine } from '@/engine.ts';
import { loadPluginFromFile } from '@/runtime/hot-reload.ts';

function withTmp<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(`${tmpdir()}/polaris-hot-reload-`);
  return Promise.resolve(fn(dir)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

// Plugin fixtures use raw object literals — definePlugin/defineTool are
// identity helpers at runtime, so a plugin loaded via dynamic-import from
// a tmp dir (no @polaris/plugin-api in scope) works fine with literals.
const PLUGIN_V1 = `export default {
  name: 'demo',
  version: '1.0.0',
  capabilities: [],
  activates: { always: true },
  setup({ host }) {
    const sub = host.tools.register({
      name: 'demo.greet',
      description: 'greet (v1)',
      inputSchema: { type: 'object', additionalProperties: false },
      async execute() { return 'hello v1'; },
    });
    return { [Symbol.asyncDispose]: async () => { sub[Symbol.dispose](); } };
  },
};
`;

test('HR1 — loadPluginFromFile loads a plugin and registers its tools owner-keyed by path', async () => {
  await withTmp(async (dir) => {
    const path = resolve(dir, 'demo.ts');
    writeFileSync(path, PLUGIN_V1);
    await using engine = createEngine({ storagePath: ':memory:' });
    const handle = await loadPluginFromFile(engine, path, '0.0.0');
    expect(handle).not.toBeNull();
    expect(engine.tools.get('demo.greet')?.description).toBe('greet (v1)');
  });
});
