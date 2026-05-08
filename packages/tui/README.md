# @polaris/tui

Shared `@opentui/react` component library for terminal UIs sitting on
top of a Polaris agent.

## What it is

Skeleton. Currently `src/index.ts` only exports `{}`. The plan: a
small library of calm-by-default terminal components built on
[`@opentui/react`](https://github.com/sst/opentui) — the same stack
opencode and the official Anthropic TUI both moved to after Ink's
incremental-update wall — that the CLI's interactive mode uses, and
that any third-party TUI can pull in to render Polaris views without
re-implementing them.

Calm-by-default means: no animation, copy-paste-friendly, scroll-
respecting, `--plain` auto-detect for non-TTY (CI, tmux, screen
readers).

## Status

Skeleton. Lands on **milestone M3**.

Components planned:

- `<Composer>` — input box, history, slash commands
- `<Transcript>` — scroll-friendly conversation view
- `<CostMeter>` — live tokens / dollars / budget chrome
- `<ToolEvent>` — streaming tool progress + result
- `<PermissionPrompt>` — approval UI with capability/path explainer
- `<SessionGraph>` — branch picker, fork, replay

The data model is already in place — see
`createTranscriptObserver` in [`@polaris/sdk`](../sdk) — so component
work is mostly a matter of binding to `subscribe` / `getSnapshot`.

## When you'd reach for this (eventually)

- Building a TUI on top of a Polaris agent and not wanting to
  re-render the conversation view from scratch.
- Building tooling that wants Polaris's cost meter / permission prompt
  exactly as the CLI shows them.

## See also

- [`@opentui/react`](https://github.com/sst/opentui) — the renderer.
- [`@polaris/sdk`](../sdk) — `createTranscriptObserver`,
  `createCostTracker` are the data sources these components will bind
  to.
- [Root README](../../README.md) for design tenet #4 (calm by default).
