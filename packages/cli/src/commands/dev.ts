import { defineCommand } from 'citty';
import { resolve, isAbsolute } from 'node:path';
import { existsSync } from 'node:fs';
import pc from 'picocolors';
import { createEngine, loadPluginFromFile, watchPluginFile } from '@polaris/sdk';

/**
 * `polaris dev` — plugin authoring helpers.
 *
 *   polaris dev plugin <path>      Load + watch a plugin file. Edits to the
 *                                  source hot-reload the plugin in the
 *                                  running engine — Raycast-tier loop.
 *   polaris dev scaffold <name>    Generate a starter plugin (M2 — TODO).
 */
export const devCommand = defineCommand({
  meta: {
    name: 'dev',
    description: 'Plugin authoring helpers — hot-reload, scaffolding.',
  },
  subCommands: {
    plugin: defineCommand({
      meta: {
        name: 'plugin',
        description: 'Load a plugin file and hot-reload on edits.',
      },
      args: {
        path: {
          type: 'positional',
          required: true,
          description: 'Path to the plugin .ts file.',
        },
      },
      async run({ args }) {
        const cwd = process.cwd();
        const rawPath = String(args.path);
        const path = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath);
        if (!existsSync(path)) {
          console.error(pc.red(`No such file: ${path}`));
          process.exit(1);
        }

        await using engine = createEngine({ cwd, storagePath: ':memory:' });

        // Surface engine bus events the user cares about while authoring.
        using sub1 = engine.bus.on('plugin.loaded', (e: { id: string; version: string }) => {
          console.log(pc.green('●') + pc.dim(` loaded   ${pretty(e.id)}  v${e.version}`));
          summarizeRegistrations(engine, e.id);
        });
        using sub2 = engine.bus.on('plugin.unloaded', (e: { id: string }) => {
          console.log(pc.dim(`○ unloaded ${pretty(e.id)}`));
        });
        using sub3 = engine.bus.on(
          'plugin.error',
          (e: { id: string; error: { message: string } }) => {
            console.log(pc.red(`✗ error    ${pretty(e.id)}: ${e.error.message}`));
          },
        );
        using sub4 = engine.bus.on('error', (err: Error) => {
          console.log(pc.dim(`  · ${err.message}`));
        });
        void sub1;
        void sub2;
        void sub3;
        void sub4;

        console.log(pc.cyan(`polaris dev`) + pc.dim(` watching ${path}`));
        console.log('');

        let handle: Awaited<ReturnType<typeof loadPluginFromFile>>;
        try {
          handle = await loadPluginFromFile(engine, path, '0.0.0');
        } catch (e) {
          console.error(pc.red(`✗ initial load failed: ${(e as Error).message}`));
          process.exit(1);
        }

        const watcher = watchPluginFile(handle, {
          debounceMs: 200,
          onReload: (r: import('@polaris/sdk').ReloadResult) => {
            if (r.status === 'ok') {
              console.log(
                pc.green('●') +
                  pc.dim(' reloaded ') +
                  (r.previousVersion ?? '?') +
                  pc.dim(' → ') +
                  pc.bold(r.nextVersion ?? '?'),
              );
              summarizeRegistrations(engine, handle.ownerKey);
            } else {
              console.log(pc.red('✗ reload failed: ') + r.error.message);
              console.log(pc.dim('  (previous version still active)'));
            }
          },
        });

        console.log(pc.dim('Edit the file to trigger reload. Ctrl-C to stop.'));
        console.log('');

        // Block until SIGINT/SIGTERM, then clean up.
        await new Promise<void>((resolveFn) => {
          const stop = async () => {
            console.log(pc.dim('\nstopping...'));
            watcher.stop();
            await handle.unload();
            resolveFn();
          };
          process.on('SIGINT', stop);
          process.on('SIGTERM', stop);
        });
      },
    }),
    scaffold: defineCommand({
      meta: {
        name: 'scaffold',
        description: 'Generate a starter plugin.',
      },
      args: { name: { type: 'positional', required: true } },
      async run({ args }) {
        console.log(pc.yellow('Scaffold support lands in M2.'));
        console.log(pc.dim(`Will create: plugins/${args.name}/`));
        process.exit(0);
      },
    }),
  },
});

/**
 * Print a one-line summary of what the plugin registered, so the author
 * gets a fast confirmation on every reload.
 */
function summarizeRegistrations(
  engine: ReturnType<typeof createEngine>,
  ownerKey: string,
): void {
  // Owner-keyed inspection isn't part of OwnerRegistry's public Interface
  // today; we approximate by listing all entries. Plugin authors typically
  // run `polaris dev` against one plugin at a time, so total-count is
  // good enough for the UI.
  const tools = engine.tools.list();
  const hooks = engine.hooks.list().filter((h: import('@polaris/sdk').HookHandler) => h.source === ownerKey);
  const skills = engine.skills.list();
  const parts: string[] = [];
  if (tools.length > 0) parts.push(`${tools.length} tool${tools.length === 1 ? '' : 's'}`);
  if (hooks.length > 0) parts.push(`${hooks.length} hook${hooks.length === 1 ? '' : 's'}`);
  if (skills.length > 0) parts.push(`${skills.length} skill${skills.length === 1 ? '' : 's'}`);
  if (parts.length > 0) {
    console.log(pc.dim(`           registered: ${parts.join(', ')}`));
  }
}

/** Render the owner key as just the file basename for a quieter UI. */
function pretty(id: string): string {
  if (id.startsWith('file:')) {
    const path = id.slice(5);
    const seg = path.split('/').pop();
    return seg ?? path;
  }
  return id;
}
