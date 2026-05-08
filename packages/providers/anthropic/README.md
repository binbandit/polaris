# @polaris/provider-anthropic

Anthropic provider — streams Claude messages with prompt caching,
interleaved thinking, and fine-grained tool streaming preserved.

## What it is

A `Provider` for the Polaris engine, built on `@anthropic-ai/sdk`. The
package owns the bidirectional translation between Polaris's
normalized request / event shapes and Anthropic's Messages API. Beta
features that other harnesses flatten away (prompt caching breakpoints,
extended thinking blocks, partial tool argument streaming) survive the
trip — that's the design tenet "provider features are not flattened"
materialized.

## Models

Catalog as of May 2026 — see packages/providers/anthropic/src/models.ts:

| ID                    | Context | Max output | Caching  | Reasoning        |
| --------------------- | ------- | ---------- | -------- | ---------------- |
| `claude-opus-4-7`     | 200k    | 32k        | explicit | thinking-blocks  |
| `claude-sonnet-4-6`   | 200k    | 16k        | explicit | thinking-blocks  |
| `claude-haiku-4-5`    | 200k    | 8k         | explicit | none             |

`DEFAULT_ANTHROPIC_MODEL` is `claude-sonnet-4-6`. Pass `models:` to
`createAnthropicProvider` to override the catalog (e.g. limit to one
model or add an internal staging deployment).

## When you'd reach for this

- You want Claude in your Polaris agent — pass `createAnthropicProvider()`
  to `createAgent`.
- You want to wire Anthropic-only request features through
  `providerOptions.anthropic` (fine-grained tool streaming, computer
  use, beta headers, request metadata).
- You're studying how Polaris translates the wire protocol — the
  `translate*` functions are exported.

## In-tree

Workspace-internal. Depend on it via
`"@polaris/provider-anthropic": "workspace:*"`.

## Quick example

```ts
import { createAgent } from '@polaris/sdk';
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '@polaris/provider-anthropic';

await using agent = await createAgent({
  provider: createAnthropicProvider(),         // reads ANTHROPIC_API_KEY
  defaultModel: DEFAULT_ANTHROPIC_MODEL,
});

const result = await agent.run({
  text: 'Plan a refactor for packages/core/src/agent/loop.ts',
  reasoning: { effort: 'medium' },             // mapped to thinking-blocks
  providerOptions: {
    anthropic: {
      fineGrainedToolStreaming: true,
      betaHeaders: ['interleaved-thinking-2025-05-14'],
    },
  },
});
```

## Key APIs

- `createAnthropicProvider(config?)` — packages/providers/anthropic/src/provider.ts:55.
  `config` accepts `apiKey`, `baseURL`, and a custom `models` catalog.
  Throws `ProviderError('ANTHROPIC_NO_KEY', …)` if neither `apiKey` nor
  `ANTHROPIC_API_KEY` is set.
- `ANTHROPIC_CAPABILITIES` — packages/providers/anthropic/src/provider.ts:43.
  The `ProviderCapabilities` snapshot (toolUse, parallelTools,
  partialToolStreaming, thinking-blocks reasoning, explicit caching,
  computer use, vision).
- `ANTHROPIC_MODELS`, `DEFAULT_ANTHROPIC_MODEL`, `findAnthropicModel(id)`
  — packages/providers/anthropic/src/models.ts:9.
- `translateRequest({ system, messages, tools })`,
  `translateStopReason(reason)` — packages/providers/anthropic/src/translate.ts.
  Polaris → Anthropic request translation.
- `translateEvents(stream)` — packages/providers/anthropic/src/provider.ts.
  Anthropic SSE → Polaris `NormalizedEvent` async iterable.
- `AnthropicProviderOptions` — augments core `ProviderOptions` via
  declaration merging, so `providerOptions: { anthropic: {…} }` is
  typed.

## Auth

Set `ANTHROPIC_API_KEY` in the environment, or pass `apiKey` to
`createAnthropicProvider({ apiKey })`. `baseURL` is supported for
proxy / Bedrock-style deployments.

## Tests / development

```bash
cd packages/providers/anthropic
bun test
```

Tests are pure translators (request shape + stream event mapping); no
network access. Live against the Anthropic API requires
`ANTHROPIC_API_KEY` and is exercised through the SDK and CLI, not via
unit tests in this package.

## See also

- [`@polaris/core`](../../core) — `Provider`, `StreamRequest`,
  `NormalizedEvent`, `Usage` types.
- [`@polaris/sdk`](../../sdk) — `createAgent({ provider })`.
- Sibling providers: [`openai`](../openai),
  [`openai-compat`](../openai-compat), [`google`](../google).
