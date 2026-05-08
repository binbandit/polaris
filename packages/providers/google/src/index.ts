/**
 * @polaris/provider-google — Gemini adapter (M1).
 *
 * Uses `@google/genai` (the unified SDK). The legacy `@google/generative-ai`
 * is deprecated since Nov 30 2025 and shouldn't be used for new code.
 *
 * Function calling: `functionDeclarations` with `parametersJsonSchema`,
 * model returns `FunctionCall`, we reply with `FunctionResponse`. Streaming
 * via `generateContentStream`. Multimodal in, JSON-strict out via
 * `responseSchema`. Live API (WS audio/video) is out of v1 scope.
 *
 * Note: Gemini's older "OpenAPI subset" path is downcasted from JSON
 * Schema 2020-12 at the edge — full 2020-12 features in tool input
 * schemas may not survive translation.
 */
export {};
