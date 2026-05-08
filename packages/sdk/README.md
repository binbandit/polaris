# @polaris/sdk

Embed the Polaris agent in your own app.

## What it is

The friendly façade on top of [`@polaris/core`](../core). Wraps an
`Engine` with per-turn session bookkeeping (createTurn → finishTurn →
setHead → cumulative usage), a one-call `run` / `prompt` /
`streamEvents` interface, and ready-made helpers — `createCostTracker`
for budget chrome, `createTranscriptObserver` for `useSyncExternalStore`-
shaped UI subscribers.

The SDK also re-exports everything plugin authors and provider authors
need (`definePlugin`, `defineTool`, `Provider`, `StreamRequest`,
`PermissionPolicy`, …) so most apps only ever import from this one
package.

## When you'd reach for this

- Building a CLI / TUI / web frontend that runs an agent locally and
  wants a one-call `agent.run({ text })`.
- Hosting Polaris inside a long-running process (an editor extension,
  a Discord bot, a notebook kernel) where you'll subscribe to engine
  events and react.
- Writing tests that need the full agent pipeline (provider → loop →
  tool → session) but a fake provider and `:memory:` SQLite.
- Implementing a higher-level service (e.g. the `@polaris/server`
  daemon) that needs the agent shape but its own transport.

If you're authoring a *plugin*, depend on `@polaris/plugin-api` instead
— it's a strict subset and won't pull in the engine.

## In-tree

Workspace-internal. Depend on it via `"@polaris/sdk": "workspace:*"`.

## Quick example

```ts
import { createAgent } from '@polaris/sdk';
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '@polaris/provider-anthropic';
import fsPlugin from '@polaris/plugin-fs';
import searchPlugin from '@polaris/plugin-search';

await using agent = await createAgent({
  provider: createAnthropicProvider(),
  plugins: [fsPlugin, searchPlugin],
  defaultModel: DEFAULT_ANTHROPIC_MODEL,
});

// Subscribe to anything you'd render in a UI.
using textSub = agent.bus.on('stream.event', (e) => {
  if (e.event.type === 'text-delta') process.stdout.write(e.event.text);
});

const result = await agent.run({ text: 'Summarize packages/core/src/engine.ts' });
console.log(`\n${result.usage.totalTokens} tok · $${(result.costMicroUsd / 1_000_000).toFixed(4)}`);
```

For UI hosts that want a React-shaped store:

```ts
import { createTranscriptObserver } from '@polaris/sdk';

using observer = createTranscriptObserver(agent.bus);
const unsub = observer.subscribe(() => render(observer.getSnapshot()));
```

For live cost / budget enforcement:

```ts
import { createCostTracker } from '@polaris/sdk';

using meter = createCostTracker(agent.bus, {
  budgetMicroUsd: 500_000,           // $0.50 cap
  contextWindow: 200_000,
  onBudgetWarn: (s) => console.warn(`80% used — ${s.fraction}`),
  onBudgetExceeded: (s) => abort.abort(),
});
```

## Key APIs

- `createAgent(opts)` — packages/sdk/src/agent.ts:121. The main
  entrypoint. Returns an `Agent` exposing `bus`, `tools`, `hooks`,
  `providers`, `sessions`, `skills`, plus `run`, `streamEvents`, and
  `prompt`.
- `Agent.run(opts)` / `Agent.prompt(text, opts?)` — drive a single turn,
  await `RunResult` (text, usage, cost, stopReason, toolCalls).
- `Agent.streamEvents(opts)` — async iterable of `StreamPacket`s
  (`engine` events plus a final `final` packet with the `RunResult`).
- `createCostTracker(bus, opts?)` — packages/sdk/src/cost-tracker.ts:53.
  Folds `usage.tick` events into running totals; fires
  `onBudgetWarn`/`onBudgetExceeded` once each.
- `createTranscriptObserver(bus)` — packages/sdk/src/transcript-observer.ts:80.
  `subscribe + getSnapshot` shape for `useSyncExternalStore`. Snapshot
  identity is stable when nothing has changed.
- Re-exports from `@polaris/core` — `createEngine`, `createEventBus`,
  `definePlugin`, `defineTool`, `loadProjectConfig`, `compactSession`,
  `DEFAULT_POLICY`, `YOLO_POLICY`, all the branded id factories
  (`SessionId`, `TurnId`, `MessageId`, `ToolCallId`, `HookId`), and
  every public type.

## Tests / development

```bash
cd packages/sdk
bun test
```

Tests use scripted (in-process) providers — no API keys needed. Areas
covered: agent run/stream, compaction wiring, cost meter end-to-end,
skills wiring, transcript observer.

## See also

- [`@polaris/core`](../core) for the underlying engine.
- [`@polaris/plugin-api`](../plugin-api) for plugin authoring types.
- [`@polaris/server`](../server) — what wraps the SDK for HTTP+SSE.
- Provider packages: [`anthropic`](../providers/anthropic),
  [`openai`](../providers/openai),
  [`openai-compat`](../providers/openai-compat),
  [`google`](../providers/google).
