import { defineCommand } from 'citty';
import pc from 'picocolors';

/**
 * Placeholder for `polaris dev` — the hot-reloading plugin author loop. The
 * real implementation lands with the plugin-testkit + file-watcher in M2.
 */
export const devCommand = defineCommand({
  meta: {
    name: 'dev',
    description: 'Plugin authoring helpers (scaffold, hot-reload). M2.',
  },
  subCommands: {
    plugin: defineCommand({
      meta: { name: 'plugin', description: 'Scaffold a new plugin.' },
      args: { name: { type: 'positional', required: true } },
      async run({ args }) {
        console.log(pc.yellow('Scaffold support is coming in M2.'));
        console.log(pc.dim(`Will create: plugins/${args.name}/`));
        process.exit(0);
      },
    }),
  },
});
