# @polaris/plugin-todos

Durable, fork-aware task list for the agent.

## What it is

Skeleton. Currently `src/index.ts` only exports `{}`. The intent: a
todo list persisted in the session's SQLite store so a list survives
restarts and forks, with the TUI sidebar (M3) rendering the active
list with progress markers.

The design fix this targets is the "agentic amnesia" pain (e.g.
Goose's tool-call args getting lost between turns): the list lives
outside the prompt, addressable by stable ids, so the model treats it
as state to mutate rather than chat to re-derive.

## Status

Skeleton. Lands on **milestone M1**.

Tools planned (sketch):

- `todos.add` — insert items with `text`, optional `parent`
- `todos.list` — current list for the session
- `todos.update` — change text or status (`pending` / `in_progress` /
  `done` / `cancelled`)
- `todos.remove` — delete by id

Storage will live alongside other session state in
`<cwd>/.polaris/sessions.sqlite` so fork operations on the session
graph clone the list naturally.

## When you'd reach for this (eventually)

- Letting the agent plan multi-step work and not re-plan on every
  turn.
- Surfacing progress in a TUI / IDE without inventing a parallel
  store.

## See also

- [`@polaris/core`](../../packages/core) — the session store the list
  will piggyback on.
- [`@polaris/tui`](../../packages/tui) — the renderer for the planned
  sidebar.
- [Root README](../../README.md) for milestones.
