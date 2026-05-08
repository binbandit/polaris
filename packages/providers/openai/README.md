# @polaris/provider-openai

OpenAI provider for Polaris. Uses the Responses API — the recommended
path since GPT-5.4.

## What it is

A `Provider` for the Polaris engine, built on the official `openai`
SDK against `/v1/responses`. Chat Completions still works for
back-compat but loses features each release; this package doesn't
expose it.

Reasoning models surface effort levels through the standard
`reasoning.effort` knob (`minimal | low | medium | high`). Caching is
automatic on the Responses API — `cacheReadInputTokens` and
`cacheWriteInputTokens` are populated from the usage payload without
any caller action.

## Models

Catalog as of May 2026 — see packages/providers/openai/src/models.ts:

| ID            | Context | Max output | Reasoning levels                    |
| ------------- | ------- | ---------- | ----------------------------------- |
| `gpt-5.5`     | 1M      | 64k        | minimal / low / medium / high       |
| `gpt-5.5-pro` | 1M      | 64k        | minimal / low / medium / high       |
| `gpt-5.2`     | 400k    | 32k        | minimal / low / medium / high       |

`DEFAULT_OPENAI_MODEL` is `gpt-5.5`.

## When you'd reach for this

- You want GPT in your Polaris agent — pass `createOpenAiProvider()`
  to `createAgent`.
- You want OpenAI-shaped translation primitives without the engine
  glue (e.g. for a custom Adapter); the request and event translators
  are exported.

## In-tree

Workspace-internal. Depend on it via
`"@polaris/provider-openai": "workspace:*"`.

## Quick example

```ts
import { createAgent } from '@polaris/sdk';
import { createOpenAiProvider, DEFAULT_OPENAI_MODEL } from '@polaris/provider-openai';

await using agent = await createAgent({
  provider: createOpenAiProvider(),     // reads OPENAI_API_KEY
  defaultModel: DEFAULT_OPENAI_MODEL,
});

const result = await agent.run({
  text: 'Refactor this and explain trade-offs',
  reasoning: { effort: 'medium' },
});
```

## Key APIs

- `createOpenAiProvider(config?)` — packages/providers/openai/src/provider.ts.
  `config` accepts `apiKey`, `baseURL`, and a custom `models` catalog.
  Reads `OPENAI_API_KEY` when no `apiKey` is passed.
- `OPENAI_CAPABILITIES` — `ProviderCapabilities` snapshot (toolUse,
  parallelTools, partialToolStreaming, automatic caching, effort-style
  reasoning, vision).
- `OPENAI_MODELS`, `DEFAULT_OPENAI_MODEL`, `findOpenAiModel(id)` —
  packages/providers/openai/src/models.ts:15.
- `translateRequest`, `translateStopReason`, `translateToolChoice`,
  `translateEvents` — packages/providers/openai/src/translate.ts and
  `provider.ts`. Polaris ↔ Responses API.
- `OpenAiRequest`, `OpenAiInputItem`, `OpenAiMessageItem`,
  `OpenAiContentPart`, `OpenAiFunctionCall`, `OpenAiFunctionCallOutput`,
  `OpenAiTool` — exported types for the wire shape.
- `OpenAiProviderOptions` — augments core `ProviderOptions` via
  declaration merging.

## Auth

Set `OPENAI_API_KEY`, or pass `apiKey` to `createOpenAiProvider`.
`baseURL` lets you point at Azure OpenAI, an internal proxy, or any
other Responses-API-shaped endpoint that authenticates with a bearer
token.

## Tests / development

```bash
cd packages/providers/openai
bun test
```

Translation-only tests (request shape, stream events). No live API
required.

## See also

- For OpenAI-wire-compatible **non-OpenAI** endpoints (Groq,
  OpenRouter, Ollama, LM Studio, vLLM, llama.cpp), use
  [`@polaris/provider-openai-compat`](../openai-compat) — it speaks
  Chat Completions, which those backends standardized on.
- Sibling providers: [`anthropic`](../anthropic), [`google`](../google).
- [`@polaris/sdk`](../../sdk) for the calling shape.
