/**
 * @polaris/provider-openai — OpenAI Responses API adapter (M1).
 *
 * Models: GPT-5.5, GPT-5.5-pro, GPT-5.2 (legacy), reasoning variants.
 * Uses the Responses API (`client.responses.create`) which is the
 * recommended path since GPT-5.4 — Chat Completions loses features each
 * release and no longer supports tool calling with `reasoning: 'none'`.
 *
 * Translation:
 *   - Polaris ContentParts → Responses API `input` items
 *   - Built-in hosted tools (web_search, file_search, code_interpreter,
 *     image_generation, remote MCP) exposed via providerOptions.openai
 *   - Structured Outputs via response_format with strict JSON schema
 *   - `store: true` for previous_response_id round-tripping; ZDR mode
 *     re-sends output items inline
 *   - Reasoning summaries surfaced as `thinking-delta` events
 */
export {};
