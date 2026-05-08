# @polaris/plugin-git

Git tools — Aider-style commit-per-edit, branch awareness, undo via
`git revert`.

## What it is

Skeleton. The intended plugin adopts Aider's git-native loop: every
assistant edit is a commit, undo is `git revert`, branches are first-
class. No bespoke "checkpoint" system to bug out (cf. cline #4388 — a
checkpointing system that drifts out of sync with reality).

Notably absent from the plan: `git.add` with no path filter — the
opencode #3176 footgun where `git add .` on a 45 GB / 54k-file tree
halts the system. The intent is to require explicit paths and bound
directory size before any add operation.

## Status

Skeleton — `src/index.ts` only exports `{}`. Lands on **milestone M1**.

Tools planned:

- `git.status` — branch + dirty file list
- `git.diff` — `--cached` or working-tree
- `git.log` — bounded history
- `git.commit` — message + explicit path list
- `git.branch` — create / switch
- `git.revert` — undo by SHA, the default undo path

## When you'd reach for this (eventually)

- Letting the agent commit its own work cleanly so a session is also
  a reviewable history.
- Letting the user undo a turn with `git revert` instead of trying to
  reverse-apply diffs from a checkpoint store.

## See also

- Aider's git integration — the design template.
- [`@polaris/plugin-fs`](../fs) — likely composed with this plugin to
  produce the commit-per-edit loop.
- [Root README](../../README.md) for milestones.
