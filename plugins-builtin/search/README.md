# @polaris/plugin-search

Glob and grep tools, gitignore-aware.

## What it is

Two tools the model uses to find code without reading whole files:

- `search.glob` — list files matching a pattern (e.g. `**/*.ts`).
- `search.grep` — find files containing a pattern (literal substring
  by default; `regex: true` opts into regular expressions).

Both honor the project root sandbox (absolute paths and `..` segments
are rejected) and respect `.gitignore` plus an always-ignore list
(`node_modules/`). Glob compilation goes through `compileGlob` from
`@polaris/core` so `**` and `*` mean the same thing here as in the
permission matcher and skill activation triggers.

`search.grep` accepts an optional `glob:` filter to scope the search,
and a `maxHits` cap (default 200) — over the cap, results come back
with `truncated: true` rather than running unbounded.

## When you'd reach for this

- Almost every agent — pass it in `plugins:` to `createAgent`.
- Studying gitignore matching written from scratch in TS — the
  `compileIgnore` helper at the bottom of `src/index.ts` is short and
  documented.

## In-tree

Workspace-internal. Depend on it via
`"@polaris/plugin-search": "workspace:*"`.

## Quick example

```ts
import { createAgent } from '@polaris/sdk';
import searchPlugin from '@polaris/plugin-search';
import fsPlugin from '@polaris/plugin-fs';
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '@polaris/provider-anthropic';

await using agent = await createAgent({
  provider: createAnthropicProvider(),
  defaultModel: DEFAULT_ANTHROPIC_MODEL,
  plugins: [fsPlugin, searchPlugin],
});

await agent.run({ text: 'Find every TODO in TypeScript files and group by file.' });
```

## Key APIs

- `default export` — the `PluginDefinition` (plugins-builtin/search/src/index.ts:6).
- Activation: `{ always: true }` — eager. Capabilities requested:
  `fs:read:**`, `fs:list:**`.

## Tests / development

```bash
cd plugins-builtin/search
bun test
```

Tests cover glob results, grep matches (literal and regex), gitignore
respect, sandbox refusal, and truncation behavior. They run via
`@polaris/plugin-testkit`'s `makeHarness`.

## See also

- [`@polaris/plugin-api`](../../packages/plugin-api) and
  [`@polaris/plugin-testkit`](../../packages/plugin-testkit).
- Sibling plugins: [`fs`](../fs), [`shell`](../shell).
- [`@polaris/repo-map`](../../packages/repo-map) — the higher-level
  "what's relevant" tool, planned for M3.
