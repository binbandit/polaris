# @polaris/repo-map

Tree-sitter + PageRank repository map for context selection.

## What it is

Skeleton. The intent is Aider's killer feature, generalized: parse the
repo with tree-sitter, build a definition/reference graph, run PageRank
to score symbols, and expose a `repo_map.relevant(query, k)` tool the
model calls on demand. The opencode / Claude Code class of harness
loads whole files when one symbol was the actual ask, wasting context.

## Status

Skeleton — `src/index.ts` only exports `{}`. Lands on **milestone M3**.

Public surface (planned):

- `createRepoMap({ root, languages? })` → `Promise<RepoMap>`
- `repoMap.relevant(query, k)` → ranked symbols
- `repoMap.invalidate(path)` — call after edits
- `repoMap.export()` — serialize to disk for caching

## When you'd reach for this (eventually)

- Loading a Polaris agent against a large codebase and wanting the
  model to know what's defined where without spending a turn on
  `fs.list` + `fs.read`.
- Building a custom retrieval tool on top of the same graph.

## See also

- Aider's repo map: <https://aider.chat/docs/repomap.html> — the
  inspiration.
- [`plugins-builtin/search`](../../plugins-builtin/search) — what the
  agent uses today for code lookup.
- [Root README](../../README.md) for milestones.
