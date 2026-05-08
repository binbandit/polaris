import { definePlugin, defineTool } from '@polaris/plugin-api';

export default definePlugin({
  name: 'polaris.search',
  version: '0.0.0',
  description: 'Search tools — glob and grep',
  capabilities: ['fs:read:**', 'fs:list:**'],
  activates: { always: true },

  setup({ host }) {
    const root = host.project.root;

    const glob = host.tools.register(
      defineTool({
        name: 'search.glob',
        title: 'Glob files',
        description: 'Find files in the project matching a glob pattern.',
        capabilities: ['fs:list:**'],
        parallelSafe: true,
        inputSchema: {
          type: 'object',
          properties: {
            pattern: { type: 'string', description: 'Glob pattern, e.g. "**/*.ts"' },
          },
          required: ['pattern'],
          additionalProperties: false,
        },
        async execute(input) {
          const args = input as { pattern: string };
          const g = new Bun.Glob(args.pattern);
          const out: string[] = [];
          for await (const f of g.scan({ cwd: root, onlyFiles: true, dot: false })) {
            if (isAlwaysIgnored(f)) continue;
            out.push(f);
          }
          return out;
        },
      }),
    );

    return {
      [Symbol.asyncDispose]: async () => {
        glob[Symbol.dispose]();
      },
    };
  },
});

const ALWAYS_IGNORE = ['node_modules/'];

function isAlwaysIgnored(relPath: string): boolean {
  return ALWAYS_IGNORE.some((seg) => relPath.startsWith(seg) || relPath.includes(`/${seg}`));
}
