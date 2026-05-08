# @polaris/create

Scaffolders for plugins, skills, and providers.

## What it is

Currently a skeleton. The intent is `bun create polaris-app` (and
`polaris dev scaffold <name>`) writing a working plugin / skill /
provider folder in well under a minute, including hot-reload setup.

Templates planned:

- `plugin/` — basic plugin with one tool, hot-reload-ready
- `plugin-mcp/` — MCP server bridge plugin
- `plugin-provider/` — custom provider plugin
- `skill/` — Claude-Code-compatible skill directory
- `provider/` — a standalone provider package

## Status

Skeleton. `src/index.ts` only exports `{}`. Lands on **milestone M2**
together with the `polaris dev scaffold` command in
[`@polaris/cli`](../cli) (`packages/cli/src/commands/dev.ts:112` is the
matching placeholder).

## When you'd reach for this

- You want to start a plugin and not copy/paste boilerplate.
- You want a working hot-reload loop without reading the engine source.

For now, see `polaris dev plugin <path>` (already shipping) for the
hot-reload half of the story and `plugins-builtin/fs` /
`plugins-builtin/search` / `plugins-builtin/shell` for known-good
plugin shapes you can copy by hand.

## See also

- [`@polaris/plugin-api`](../plugin-api) — what the templates target.
- [`@polaris/plugin-testkit`](../plugin-testkit) — what the templates wire
  up for tests.
- [Root README](../../README.md) for the project's roadmap.
