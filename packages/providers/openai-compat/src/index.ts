/**
 * @polaris/provider-openai-compat — adapter for OpenAI-wire-compatible
 * endpoints (M1).
 *
 * Targets:
 *   OpenRouter      https://openrouter.ai/api/v1
 *   Groq            https://api.groq.com/openai/v1
 *   Ollama          http://localhost:11434/v1
 *   LM Studio       http://localhost:1234/v1
 *   vLLM            http://localhost:8000/v1
 *   llama.cpp       (partial tool support — model-dependent)
 *
 * Uses the `openai` package with a `baseURL` override. Capability detection
 * is performed at first contact — partial-tool-streaming and parallel-tool-
 * calls support varies by backend.
 *
 * For tool-call-shy local models, Continue.dev's "system message tools"
 * synthesised tool calling pattern is on the M2 list to keep tool UX
 * consistent across weaker backends.
 */
export {};
