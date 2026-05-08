/**
 * @polaris/provider-openai-compat — adapter for OpenAI-wire-compatible
 * endpoints. One translator (Polaris ↔ Chat Completions) backs every
 * preset:
 *
 *   - Ollama        http://localhost:11434/v1
 *   - OpenRouter    https://openrouter.ai/api/v1
 *   - Groq          https://api.groq.com/openai/v1
 *   - LM Studio     http://localhost:1234/v1
 *   - vLLM          http://localhost:8000/v1
 *   - llama.cpp     (depends on build; tool support partial)
 *
 * Bring-your-own backend: createOpenAiCompatProvider({ id, baseURL, models }).
 */
export {
  createOpenAiCompatProvider,
  translateEvents,
  DEFAULT_OPENAI_COMPAT_CAPABILITIES,
} from './provider.ts';
export type { OpenAiCompatConfig, ChatStreamChunk } from './provider.ts';
export { translateRequest, translateStopReason } from './translate.ts';
export type { ChatRequest, ChatMessage, ChatToolCall, ChatTool } from './translate.ts';
export {
  createOllamaProvider,
  createOpenRouterProvider,
  createGroqProvider,
  createLmStudioProvider,
  createVllmProvider,
} from './presets.ts';
export type { PresetOptions } from './presets.ts';
