# @polaris/plugin-fs

Filesystem tools — read, write, edit, list — written against the
public plugin API.

## What it is

The first-party filesystem plugin. It registers four tools every
non-trivial agent needs and is the canonical proof that built-ins are
written through the same surface third-party plugins are. If something
here ever needs special access, the plugin API has a gap to fill —
not a special case to make.

All paths are sandboxed to the project root. Anything escaping via
`..` or absolute paths is rejected before any I/O happens; the
permission matcher is a second line of defense via `fs:read:**`,
`fs:write:**`, `fs:list:**` capabilities.

## Tools

| Name        | Approval | Notes                                                                                |
| ----------- | -------- | ------------------------------------------------------------------------------------ |
| `fs.read`   | no       | Optional `offset` (1-indexed) + `limit` for line slices                              |
| `fs.write`  | yes      | Refuses writes outside the tree, into `.git/`, or into env files                     |
| `fs.edit`   | yes      | One-occurrence replace (or `replaceAll: true`); fails if `oldText` is non-unique     |
| `fs.list`   | no       | Project-relative dir; optional glob filter                                           |

## When you'd reach for this

- Almost every Polaris agent — pass it in `plugins:` to `createAgent`.
- Studying plugin structure before writing your own — this is a small,
  complete, idiomatic example.

## In-tree

Workspace-internal. Depend on it via
`"@polaris/plugin-fs": "workspace:*"`.

## Quick example

```ts
import { createAgent } from '@polaris/sdk';
import fsPlugin from '@polaris/plugin-fs';
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '@polaris/provider-anthropic';

await using agent = await createAgent({
  provider: createAnthropicProvider(),
  defaultModel: DEFAULT_ANTHROPIC_MODEL,
  plugins: [fsPlugin],
});

await agent.run({ text: 'Read README.md and summarize it.' });
```

## Key APIs

- `default export` — the `PluginDefinition` itself, ready to drop into
  `plugins:` (plugins-builtin/fs/src/index.ts:16).
- Activation: `{ always: true }` — eager. Capabilities requested:
  `fs:read:**`, `fs:write:**`, `fs:list:**`.

## Tests / development

```bash
cd plugins-builtin/fs
bun test
```

Tests cover read (incl. offset/limit), write (incl. sandbox escape
rejection), edit (incl. non-unique `oldText`), list (incl. glob
filtering). They run via `@polaris/plugin-testkit`'s `makeHarness`.

## See also

- [`@polaris/plugin-api`](../../packages/plugin-api) — what the plugin
  is built against.
- [`@polaris/plugin-testkit`](../../packages/plugin-testkit) — the
  harness backing the tests.
- Sibling plugins: [`search`](../search), [`shell`](../shell).
