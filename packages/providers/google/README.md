# @polaris/provider-google

Google Gemini provider for Polaris.

## What it is

Skeleton. The intended adapter sits on the **unified** `@google/genai`
SDK — the legacy `@google/generative-ai` is deprecated since
Nov 30 2025 and won't be used.

The translation strategy is documented at
packages/providers/google/src/index.ts:1:

- Function calling: `functionDeclarations` with `parametersJsonSchema`,
  model returns `FunctionCall`, we reply with `FunctionResponse`.
- Streaming via `generateContentStream`.
- Multimodal in, JSON-strict out via `responseSchema`.
- Live API (WebSocket audio/video) is **out of v1 scope.**

A caveat to keep in mind: Gemini's older "OpenAPI subset" path is
downcasted from JSON Schema 2020-12 at the edge — full 2020-12
features in tool input schemas may not survive translation.

## Status

Skeleton — `src/index.ts` only exports `{}`. Lands on **milestone M1**.

## Auth

When implemented, will read `GOOGLE_API_KEY` (or accept an `apiKey`
config option), matching the pattern of the Anthropic / OpenAI
adapters.

## See also

- [`@google/genai`](https://www.npmjs.com/package/@google/genai)
- Sibling providers: [`anthropic`](../anthropic),
  [`openai`](../openai), [`openai-compat`](../openai-compat).
- [Root README](../../../README.md) for milestones.
