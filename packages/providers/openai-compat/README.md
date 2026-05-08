# @polaris/provider-openai-compat

OpenAI-wire-compatible provider adapter. One translator, many backends:
OpenRouter, Groq, Ollama, LM Studio, vLLM, llama.cpp.

## What it is

A `Provider` that speaks **Chat Completions** (the wire shape every
non-OpenAI host standardized on). The package ships a generic
constructor (`createOpenAiCompatProvider`) plus thin presets for the
common backends, each with a sensible default `baseURL`, capability
declaration, and starter model catalog.

For first-party OpenAI (`/v1/responses`), use
[`@polaris/provider-openai`](../openai) — the Responses API has
features Chat Completions doesn't, and they're worth keeping.

## Backends out of the box

| Preset                       | Default `baseURL`                  | Notes                                |
| ---------------------------- | ---------------------------------- | ------------------------------------ |
| `createOllamaProvider`       | `http://localhost:11434/v1`        | Tools: single-call per turn          |
| `createOpenRouterProvider`   | `https://openrouter.ai/api/v1`     | Reads `OPENROUTER_API_KEY`           |
| `createGroqProvider`         | `https://api.groq.com/openai/v1`   | Reads `GROQ_API_KEY`                 |
| `createLmStudioProvider`     | `http://localhost:1234/v1`         | Local                                |
| `createVllmProvider`         | `http://localhost:8000/v1`         | Local                                |

Every preset accepts `baseURL`, `apiKey`, `models`, `headers` overrides
— see packages/providers/openai-compat/src/presets.ts:14.

## When you'd reach for this

- You want a local model (Ollama, LM Studio, vLLM, llama.cpp).
- You want OpenRouter's catalog or Groq's speed.
- You're targeting any other host that exposes a Chat-Completions-
  shaped endpoint — `createOpenAiCompatProvider({ id, baseURL, models })`
  works generically.

## In-tree

Workspace-internal. Depend on it via
`"@polaris/provider-openai-compat": "workspace:*"`.

## Quick example

Local Ollama:

```ts
import { createAgent } from '@polaris/sdk';
import { createOllamaProvider } from '@polaris/provider-openai-compat';

await using agent = await createAgent({
  provider: createOllamaProvider(),       // baseURL: http://localhost:11434/v1
  defaultModel: 'llama3.3',
});

await agent.run({ text: 'review this diff' });
```

OpenRouter with an explicit catalog:

```ts
import { createOpenRouterProvider } from '@polaris/provider-openai-compat';

const provider = createOpenRouterProvider({
  models: [
    {
      id: 'openai/gpt-5.5',
      displayName: 'GPT-5.5 (OpenRouter)',
      contextWindow: 1_000_000,
      maxOutputTokens: 64_000,
      pricing: { inputPerMTok: 5, outputPerMTok: 30, cacheReadPerMTok: 2.5, cacheWritePerMTok: 5 },
      capabilities: { toolUse: true, parallelTools: true },
    },
  ],
});
```

A bring-your-own backend:

```ts
import { createOpenAiCompatProvider } from '@polaris/provider-openai-compat';

const provider = createOpenAiCompatProvider({
  id: 'my-internal',
  baseURL: 'https://llm.internal.example.com/v1',
  apiKey: process.env.INTERNAL_LLM_KEY,
  models: [/* … */],
});
```

## Key APIs

- `createOpenAiCompatProvider(config)` — packages/providers/openai-compat/src/provider.ts.
  Generic factory. `config` is `OpenAiCompatConfig`: `id`, `baseURL`,
  `apiKey`, `models`, `headers`, `capabilities`.
- `DEFAULT_OPENAI_COMPAT_CAPABILITIES` — sane Chat-Completions
  capability defaults.
- `translateRequest`, `translateStopReason`, `translateEvents` —
  packages/providers/openai-compat/src/translate.ts and `provider.ts`.
- Wire types: `ChatRequest`, `ChatMessage`, `ChatToolCall`, `ChatTool`,
  `ChatStreamChunk`.
- Presets — packages/providers/openai-compat/src/presets.ts:33,56,76,89,101.

## Pricing

Local-backend presets (Ollama, LM Studio, vLLM) ship with a $0/Mtok
default — the cost meter shows $0.00 for them, which is correct.
Hosted presets (OpenRouter, Groq) default to an empty catalog so you
opt into pricing explicitly; pass `models:` with the entries you'll
use.

## Tests / development

```bash
cd packages/providers/openai-compat
bun test
```

Tests cover translation (request and stream) plus preset wiring. No
network required.

## See also

- [`@polaris/provider-openai`](../openai) — first-party OpenAI on
  the Responses API. Use that for `gpt-5.x` directly with OpenAI;
  use this package for everyone else.
- Sibling providers: [`anthropic`](../anthropic), [`google`](../google).
