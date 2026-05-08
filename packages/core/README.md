# @polaris/core

The Polaris engine — agent loop, tool runtime, session graph, hooks,
permissions, skills, event bus.

## What it is

A small set of cooperating modules wired together by `createEngine()`:
event bus, tool registry, hook registry, provider registry, permission
matcher, tool runtime, agent loop, session store, skill registry.

The Engine deliberately knows nothing about how it's driven. The SDK
wraps it in an ergonomic `Agent` façade; the server wraps the same
Engine in HTTP+SSE. Both adapters share this exact wiring — that's the
point of the split. Plugins extend the engine through the public
[`@polaris/plugin-api`](../plugin-api).

If you want to embed the agent in an app, you almost certainly want
[`@polaris/sdk`](../sdk) instead. Reach for `@polaris/core` only when
you need direct control over the wiring (e.g. you're building a second
Adapter, or stress-testing one Module in isolation).

## When you'd reach for this

- Building a custom Adapter (a TUI, a non-SDK server, a notebook host)
  that wants the Engine without the SDK's bookkeeping.
- Writing a test that needs an Engine but no Agent — registries +
  runtime alone.
- Authoring a plugin that needs types not exported from `@polaris/plugin-api`
  (rare; that's usually a sign the public surface needs widening).
- Implementing a new provider package — `Provider`, `StreamRequest`,
  `NormalizedEvent` etc. all live here.

## In-tree

Workspace-internal. Depend on it via `"@polaris/core": "workspace:*"`.

## Quick example

```ts
import {
  createEngine,
  loadPluginInto,
  TurnId,
  newId,
  type Provider,
} from '@polaris/core';

await using engine = createEngine({
  cwd: process.cwd(),
  storagePath: ':memory:', // skip on-disk SQLite for tests
});

// Register a provider directly (in production this is usually a plugin).
engine.providers.register(myProvider, 'my-app');

// Subscribe to anything you care about. `using` auto-disposes on scope exit.
using sub = engine.bus.on('tool.after', (e) => {
  console.log(`${e.tool} ran in ${e.durationMs}ms`);
});

// Drive a turn through the loop.
const turn = engine.sessions.createTurn({
  sessionId: engine.sessions.createSession({ cwd: engine.cwd }).id,
  parent: null,
  request: { role: 'user', content: 'Hello!' },
  model: 'claude-sonnet-4-6',
  providerId: myProvider.id,
});

const result = await engine.loop.run({
  turnId: turn.id,
  provider: myProvider,
  model: 'claude-sonnet-4-6',
  history: [],
  userMessage: { role: 'user', content: 'Hello!' },
  cwd: engine.cwd,
  signal: new AbortController().signal,
  elicit: async () => ({ action: 'deny' }),
});
```

For most cases the equivalent code in `@polaris/sdk` is half the size.

## Key APIs

- `createEngine(opts)` — packages/core/src/engine.ts:67. Returns the
  `Engine` interface (bus, registries, matcher, runtime, loop, sessions,
  skills, cwd, polarisDir).
- `loadPluginInto(engine, plugin, version)` — packages/core/src/engine.ts:112.
  Construct a `PluginHost`, run the plugin's `setup()`, emit
  `plugin.loaded` / `plugin.error`.
- `createEventBus<EventMap>()` — packages/core/src/events/bus.ts:39.
  Tiny typed event bus. Subscriptions are `using`-disposable. Engine
  events are typed by `EngineEventMap` in `events/engine-events.ts`.
- `createAgentLoop(deps)` — packages/core/src/agent/loop.ts:34. Drives
  one Turn from provider stream → tool dispatch → result feed → repeat.
- `createToolRuntime(deps)` — packages/core/src/runtime/tool-runtime.ts.
  Validates input against JSON Schema, fires `tool.before`/`tool.after`
  hooks, runs the policy matcher, catches errors.
- `createSessionStore({ path })` — packages/core/src/session/store.ts.
  SQLite-backed turn graph (sessions are graphs, not logs). Pass
  `:memory:` for tests.
- `createMatcher(policy)` — packages/core/src/permissions/matcher.ts.
  Glob-based capability/path matcher. `DEFAULT_POLICY` is sandboxed;
  `YOLO_POLICY` is not.
- `loadProjectConfig(cwd)` — packages/core/src/config/load.ts. Parses
  `.polaris/config.json`, returns the typed config plus diagnostics.
- `loadSkillsDir(cwd)` / `selectActiveSkills(skills)` /
  `composeSystemPrompt(base, { active, available })` — the skills
  pipeline (Claude-Code-compatible YAML frontmatter, lazy activation).
- `compactSession(sessionId, deps)` — packages/core/src/session/compact.ts.
  Roll older turns into a summary turn. The marker constant
  `COMPACTION_MARKER` keeps reader code in sync.
- `validateJsonSchema(schema, value)` — packages/core/src/runtime/validate.ts.
  Used by the runtime; exported because plugin authors occasionally
  want the same validator.

## Public exports

`./` re-exports everything. The package.json also defines subpath
exports (`./types`, `./agent`, `./session`, `./permissions`, `./events`,
`./errors`) for downstream packages that want a narrower import.

## Tests / development

```bash
cd packages/core
bun test
```

Tests cover the bus, agent loop, tool registry/runtime, hook registry,
permission matcher, session store, compaction, skills loader, hot
reload, and YOLO policy. They run in-process with no external services
(SQLite is in-memory).

## See also

- [`@polaris/sdk`](../sdk) — the Adapter most consumers want.
- [`@polaris/plugin-api`](../plugin-api) — the surface plugin authors code against.
- [`@polaris/plugin-testkit`](../plugin-testkit) — wraps the same
  registries/runtime for a one-line test harness.
- [Root README](../../README.md) for the design tenets.
