# @polaris/cli

The `polaris` binary — headless `--print` mode today, full TUI on milestone M3.

## What it is

A [citty](https://github.com/unjs/citty)-driven CLI that wires the
`@polaris/sdk` agent to a terminal. Chooses a provider, loads the built-in
plugins (`fs`, `search`, `shell`, MCP bridge), reads `.polaris/config.json`,
and streams the run to stdout with a live cost meter. `polaris serve` boots
the same agent behind the `@polaris/server` HTTP+SSE daemon for IDEs and
web clients.

## When you'd reach for this

Internal — there's no reason to import this package. Use it in one of
these ways instead:

- Run a one-shot prompt: `polaris -p "explain the agent loop"`
- Continue a session: `polaris -s <id> "and what does the bus do?"`
- Boot the daemon: `polaris serve --port 9876`
- Author a plugin with hot-reload: `polaris dev plugin ./my-plugin.ts`
- Inspect saved sessions: `polaris sessions list`, `polaris sessions show <id>`

If you're embedding Polaris in your own app, reach for `@polaris/sdk`
directly — this package is the terminal surface only.

## In-tree

Workspace-internal. Built with `bun build --compile` to produce a single
binary at `bin/polaris` (see the root `compile` script).

## Quick example

```bash
# Headless one-shot, picks the provider from the model id.
ANTHROPIC_API_KEY=sk-... polaris -p "summarize packages/core/src/engine.ts"

# Local model via Ollama.
polaris --provider ollama -m llama3.3 "review this diff" < diff.patch

# Hard $0.50 budget — warns at 80%, aborts at 100%.
polaris --budget 0.50 "refactor src/agent/loop.ts"

# YOLO with a hard auto-approval cap (defends against runaway loops).
polaris --yolo --yolo-budget 25 "build, test, fix failures"

# Boot the daemon. CORS on by default; bind 0.0.0.0 to expose.
polaris serve
```

Polaris reads `.polaris/config.json` from the current directory if
present (MCP servers, permission policy, hooks). It also picks up
Claude-Code-compatible `.mcp.json` at the project root.

## Subcommands

| Command            | Source                                 | Notes                                        |
| ------------------ | -------------------------------------- | -------------------------------------------- |
| `run` (default)    | `src/commands/run.ts`                  | Streams a single prompt                      |
| `serve`            | `src/commands/serve.ts`                | HTTP+SSE daemon (M2)                         |
| `sessions`         | `src/commands/sessions.ts`             | `list` and `show` against the local SQLite   |
| `skills`           | `src/commands/skills.ts`               | List loaded skills                           |
| `compact`          | `src/commands/compact.ts`              | Roll older turns into a summary turn         |
| `dev plugin`       | `src/commands/dev.ts`                  | Load a plugin file with hot-reload           |

The root command itself accepts a free-form prompt for ergonomics —
`polaris "do the thing"` is shorthand for `polaris run "do the thing"`.

## Key APIs

The CLI exports its citty command in case someone wants to embed it:

- `polarisCommand` — packages/cli/src/commands/root.ts:11. The full
  command tree; pass to `runMain` or compose into another citty app.
- The binary entry is packages/cli/src/bin.ts:1.

## Tests / development

There are no unit tests for the CLI itself — coverage lives in the
underlying packages (`@polaris/sdk`, `@polaris/core`, providers). To
exercise it locally:

```bash
# From repo root.
bun run polaris -p "hello"
bun run polaris dev plugin ./scratch/myplugin.ts
```

Set `ANTHROPIC_API_KEY` (default), `OPENAI_API_KEY`, `GROQ_API_KEY`, or
`OPENROUTER_API_KEY` depending on the provider you pick.

## See also

- [`@polaris/sdk`](../sdk) — what the CLI is built on. Use this directly
  to embed the agent.
- [`@polaris/server`](../server) — backs `polaris serve`.
- [`@polaris/mcp`](../mcp) — the MCP bridge plugin loaded by `run` and `serve`.
- [Root README](../../README.md) for the project's design tenets.
