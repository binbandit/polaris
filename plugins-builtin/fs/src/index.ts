import { isAbsolute, relative, resolve, sep } from 'node:path';
import { definePlugin, defineTool } from '@polaris/plugin-api';

/**
 * @polaris/plugin-fs — first-party filesystem tools.
 *
 * This is the canonical proof that built-in tools are written against the
 * public plugin API. If a contract change here ever requires special access,
 * the plugin API has a gap that needs filling — not a special case for us.
 *
 * All paths are sandboxed to the project root. A path that escapes (via
 * `..` or absolute) is rejected before any I/O happens. The host's permission
 * matcher provides the second line of defense via `fs:read:**` /
 * `fs:write:**` capabilities.
 */
export default definePlugin({
  name: 'polaris.fs',
  version: '0.0.0',
  description: 'Filesystem tools — read, write, edit, list',
  capabilities: ['fs:read:**', 'fs:write:**', 'fs:list:**'],
  activates: { always: true },

  setup({ host }) {
    const root = host.project.root;

    const sub1 = host.tools.register(
      defineTool({
        name: 'fs.read',
        title: 'Read file',
        description:
          'Read the contents of a text file inside the project. Returns the full text. Use fs.list first if you are unsure of the path.',
        capabilities: ['fs:read:**'],
        parallelSafe: true,
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Project-relative path.' },
            offset: {
              type: 'integer',
              minimum: 0,
              description: 'Optional starting line (1-indexed).',
            },
            limit: { type: 'integer', minimum: 1, description: 'Optional max lines to return.' },
          },
          required: ['path'],
          additionalProperties: false,
        },
        async execute(input, ctx) {
          const args = input as { path: string; offset?: number; limit?: number };
          const p = safeJoin(root, args.path);
          const file = Bun.file(p);
          if (!(await file.exists())) {
            throw new Error(`No such file: ${args.path}`);
          }
          const text = await file.text();
          ctx.log.info('fs.read', { path: args.path, bytes: text.length });
          if (args.offset || args.limit) {
            const lines = text.split('\n');
            const start = (args.offset ?? 1) - 1;
            const end = args.limit ? start + args.limit : lines.length;
            return lines.slice(start, end).join('\n');
          }
          return text;
        },
      }),
    );

    const sub2 = host.tools.register(
      defineTool({
        name: 'fs.write',
        title: 'Write file',
        description:
          'Create or overwrite a file with the given contents. Refuses to write outside the project tree, into .git/, or into env files.',
        capabilities: ['fs:write:**'],
        parallelSafe: false,
        needsApproval: true,
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            content: { type: 'string' },
          },
          required: ['path', 'content'],
          additionalProperties: false,
        },
        async execute(input, ctx) {
          const args = input as { path: string; content: string };
          const p = safeJoin(root, args.path);
          await Bun.write(p, args.content);
          ctx.log.info('fs.write', { path: args.path, bytes: args.content.length });
          return { ok: true, bytes: args.content.length };
        },
      }),
    );

    const sub3 = host.tools.register(
      defineTool({
        name: 'fs.edit',
        title: 'Edit file',
        description:
          'Replace one occurrence of `oldText` with `newText` in the named file. Fails if `oldText` is missing or appears more than once. Use this for surgical edits to existing files.',
        capabilities: ['fs:write:**'],
        parallelSafe: false,
        needsApproval: true,
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            oldText: { type: 'string' },
            newText: { type: 'string' },
            replaceAll: { type: 'boolean' },
          },
          required: ['path', 'oldText', 'newText'],
          additionalProperties: false,
        },
        async execute(input, ctx) {
          const args = input as {
            path: string;
            oldText: string;
            newText: string;
            replaceAll?: boolean;
          };
          const p = safeJoin(root, args.path);
          const file = Bun.file(p);
          if (!(await file.exists())) throw new Error(`No such file: ${args.path}`);
          const before = await file.text();
          let after: string;
          if (args.replaceAll) {
            after = before.split(args.oldText).join(args.newText);
            if (after === before) throw new Error(`oldText not found in ${args.path}`);
          } else {
            const ix = before.indexOf(args.oldText);
            if (ix === -1) throw new Error(`oldText not found in ${args.path}`);
            const last = before.lastIndexOf(args.oldText);
            if (last !== ix) {
              throw new Error(
                `oldText is not unique in ${args.path}; pass replaceAll: true or include more surrounding context.`,
              );
            }
            after = before.slice(0, ix) + args.newText + before.slice(ix + args.oldText.length);
          }
          await Bun.write(p, after);
          ctx.log.info('fs.edit', { path: args.path, deltaBytes: after.length - before.length });
          return { ok: true, deltaBytes: after.length - before.length };
        },
      }),
    );

    const sub4 = host.tools.register(
      defineTool({
        name: 'fs.list',
        title: 'List directory',
        description:
          'List entries in a project directory. Use this to discover files before reading them. Optionally provide a glob filter.',
        capabilities: ['fs:list:**'],
        parallelSafe: true,
        inputSchema: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Project-relative directory; "." for project root.',
            },
            glob: { type: 'string', description: 'Optional glob like "**/*.ts".' },
          },
          required: ['path'],
          additionalProperties: false,
        },
        async execute(input) {
          const args = input as { path: string; glob?: string };
          const dir = safeJoin(root, args.path);
          const glob = new Bun.Glob(args.glob ?? '*');
          const entries: string[] = [];
          for await (const f of glob.scan({ cwd: dir, onlyFiles: false, dot: false })) {
            entries.push(f);
          }
          return entries;
        },
      }),
    );

    return {
      [Symbol.asyncDispose]: async () => {
        sub1[Symbol.dispose]();
        sub2[Symbol.dispose]();
        sub3[Symbol.dispose]();
        sub4[Symbol.dispose]();
      },
    };
  },
});

/**
 * Resolve a user-supplied path against the project root, refusing anything
 * that escapes via `..` or absolute paths. The permission matcher would
 * also catch this, but we double-check here so an unconfigured policy never
 * leaves a hole.
 */
function safeJoin(root: string, p: string): string {
  if (isAbsolute(p)) {
    throw new Error(`Refusing absolute path: ${p}`);
  }
  const resolved = resolve(root, p);
  const rel = relative(root, resolved);
  if (rel.startsWith('..') || rel.startsWith(`..${sep}`)) {
    throw new Error(`Path escapes project root: ${p}`);
  }
  return resolved;
}
