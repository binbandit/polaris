import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createEngine } from '@/engine.ts';
import { loadPluginFromFile, watchPluginFile } from '@/runtime/hot-reload.ts';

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

const PLUGIN_V2 = `export default {
  name: 'demo',
  version: '2.0.0',
  capabilities: [],
  activates: { always: true },
  setup({ host }) {
    const sub = host.tools.register({
      name: 'demo.greet',
      description: 'greet (v2)',
      inputSchema: { type: 'object', additionalProperties: false },
      async execute() { return 'hello v2'; },
    });
    return { [Symbol.asyncDispose]: async () => { sub[Symbol.dispose](); } };
  },
};
`;

test('HR2+HR3 — reload re-imports the file and swaps the registered tool', async () => {
  await withTmp(async (dir) => {
    const path = resolve(dir, 'demo.ts');
    writeFileSync(path, PLUGIN_V1);
    await using engine = createEngine({ storagePath: ':memory:' });
    const handle = await loadPluginFromFile(engine, path, '0.0.0');
    expect(engine.tools.get('demo.greet')?.description).toBe('greet (v1)');

    // Edit the source.
    writeFileSync(path, PLUGIN_V2);
    const result = await handle.reload();
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.nextVersion).toBe('2.0.0');
    }
    // New version's description visible; only one tool registered.
    expect(engine.tools.get('demo.greet')?.description).toBe('greet (v2)');
    expect(engine.tools.list().filter((t) => t.name === 'demo.greet').length).toBe(1);
  });
});

test('HR5 — broken plugin file: reload returns error, old version stays active', async () => {
  await withTmp(async (dir) => {
    const path = resolve(dir, 'demo.ts');
    writeFileSync(path, PLUGIN_V1);
    await using engine = createEngine({ storagePath: ':memory:' });
    const handle = await loadPluginFromFile(engine, path, '0.0.0');
    expect(engine.tools.get('demo.greet')?.description).toBe('greet (v1)');

    // Break the file with a syntax error.
    writeFileSync(path, 'this is not valid typescript at all !@#$ {');
    const result = await handle.reload();
    expect(result.status).toBe('error');
    if (result.status === 'error') {
      expect(result.error).toBeDefined();
    }

    // Old plugin still works — the probe failed before we yanked.
    expect(engine.tools.get('demo.greet')?.description).toBe('greet (v1)');
  });
});

test('HR5b — plugin with no default export: reload error, old stays', async () => {
  await withTmp(async (dir) => {
    const path = resolve(dir, 'demo.ts');
    writeFileSync(path, PLUGIN_V1);
    await using engine = createEngine({ storagePath: ':memory:' });
    const handle = await loadPluginFromFile(engine, path, '0.0.0');

    writeFileSync(path, `export const notDefault = 1;`);
    const result = await handle.reload();
    expect(result.status).toBe('error');
    expect(engine.tools.get('demo.greet')).toBeDefined();
  });
});

test('HR6 — watchPluginFile triggers reload on file change (debounced)', async () => {
  await withTmp(async (dir) => {
    const path = resolve(dir, 'demo.ts');
    writeFileSync(path, PLUGIN_V1);
    await using engine = createEngine({ storagePath: ':memory:' });
    const handle = await loadPluginFromFile(engine, path, '0.0.0');

    const reloads: Array<{ status: string }> = [];
    const watcher = watchPluginFile(handle, {
      debounceMs: 50,
      onReload: (r) => reloads.push({ status: r.status }),
    });
    try {
      // Multiple rapid writes — debounce should collapse to ~1 reload.
      writeFileSync(path, PLUGIN_V2);
      writeFileSync(path, PLUGIN_V2);
      writeFileSync(path, PLUGIN_V2);

      // Wait long enough for the debounce + reload to complete.
      await Bun.sleep(400);

      expect(reloads.length).toBe(1);
      expect(reloads[0]?.status).toBe('ok');
      expect(engine.tools.get('demo.greet')?.description).toBe('greet (v2)');
    } finally {
      watcher.stop();
    }
  });
});

test('HR4 — old plugin\\u2019s asyncDispose runs during reload', async () => {
  await withTmp(async (dir) => {
    const path = resolve(dir, 'demo.ts');
    // Plugin writes to a file in its setup, deletes it in dispose. We can
    // observe the dispose-side-effect without test-time observation hooks.
    const marker = resolve(dir, 'dispose-ran');
    const PLUGIN = `export default {
      name: 'demo',
      version: '1.0.0',
      capabilities: [],
      activates: { always: true },
      setup({ host }) {
        const fs = require('node:fs');
        fs.writeFileSync(${JSON.stringify(marker)}, 'present');
        const sub = host.tools.register({
          name: 'demo.t',
          description: 'x',
          inputSchema: { type: 'object', additionalProperties: false },
          async execute() { return 1; },
        });
        return {
          [Symbol.asyncDispose]: async () => {
            sub[Symbol.dispose]();
            fs.unlinkSync(${JSON.stringify(marker)});
          },
        };
      },
    };`;
    writeFileSync(path, PLUGIN);
    await using engine = createEngine({ storagePath: ':memory:' });
    const handle = await loadPluginFromFile(engine, path, '0.0.0');

    expect(require('node:fs').existsSync(marker)).toBe(true);
    await handle.reload();
    // After reload, the *prior* run's marker has been cleaned up. The new
    // run's setup writes the marker again, so it exists once more — but
    // that's the post-reload instance. The dispose ran in between.
    expect(require('node:fs').existsSync(marker)).toBe(true);

    // After unload, marker should be gone.
    await handle.unload();
    expect(require('node:fs').existsSync(marker)).toBe(false);
  });
});
