import type { ModelInfo, Provider } from '@polaris/core';
import { createOpenAiCompatProvider } from './provider.ts';

/**
 * Preset wrappers for popular OpenAI-compatible backends. Each is a thin
 * specialization of createOpenAiCompatProvider with a sensible default
 * baseURL, capability declaration, and a starter model catalog.
 *
 * Users always have an escape hatch: every preset accepts `models` to
 * override the catalog, and `baseURL` to point at a non-default endpoint
 * (e.g. Ollama on a remote host).
 */

export interface PresetOptions {
  /** Override the default endpoint. */
  readonly baseURL?: string;
  /** API key. Local backends usually accept any string. */
  readonly apiKey?: string;
  /** Override the model catalog the provider advertises. */
  readonly models?: readonly ModelInfo[];
  /** Extra HTTP headers passed on every request. */
  readonly headers?: Readonly<Record<string, string>>;
}

// ── Ollama ─────────────────────────────────────────────────────────────────

const OLLAMA_DEFAULT_MODELS: readonly ModelInfo[] = [
  freeModel('llama3.3', 'Llama 3.3 (Ollama)', 128_000, 8_192),
  freeModel('qwen2.5-coder', 'Qwen 2.5 Coder (Ollama)', 128_000, 8_192),
  freeModel('deepseek-coder-v2', 'DeepSeek Coder v2 (Ollama)', 128_000, 8_192),
];

export function createOllamaProvider(opts: PresetOptions = {}): Provider {
  return createOpenAiCompatProvider({
    id: 'ollama',
    baseURL: opts.baseURL ?? 'http://localhost:11434/v1',
    apiKey: opts.apiKey ?? 'ollama',
    models: opts.models ?? OLLAMA_DEFAULT_MODELS,
    ...(opts.headers ? { headers: opts.headers } : {}),
    capabilities: {
      toolUse: true,
      parallelTools: false, // Ollama tool-use is single-call per turn
      partialToolStreaming: false,
      reasoning: { kind: 'none' },
      caching: 'none',
      computerUse: false,
      visionInput: false,
      audioInput: false,
      schemaDialect: 'json-schema-2020-12',
    },
  });
}

// ── OpenRouter ─────────────────────────────────────────────────────────────

export function createOpenRouterProvider(opts: PresetOptions = {}): Provider {
  const apiKey = opts.apiKey ?? process.env.OPENROUTER_API_KEY;
  return createOpenAiCompatProvider({
    id: 'openrouter',
    baseURL: opts.baseURL ?? 'https://openrouter.ai/api/v1',
    apiKey: apiKey ?? '',
    // OpenRouter exposes hundreds of models; passing an explicit catalog
    // is expected. We default to an empty catalog so users see the error
    // immediately rather than getting a runtime surprise.
    models: opts.models ?? [],
    headers: {
      'HTTP-Referer': 'https://polaris.dev',
      'X-Title': 'Polaris',
      ...(opts.headers ?? {}),
    },
  });
}

// ── Groq ───────────────────────────────────────────────────────────────────

export function createGroqProvider(opts: PresetOptions = {}): Provider {
  const apiKey = opts.apiKey ?? process.env.GROQ_API_KEY;
  return createOpenAiCompatProvider({
    id: 'groq',
    baseURL: opts.baseURL ?? 'https://api.groq.com/openai/v1',
    apiKey: apiKey ?? '',
    models: opts.models ?? [],
    ...(opts.headers ? { headers: opts.headers } : {}),
  });
}

// ── LM Studio ──────────────────────────────────────────────────────────────

export function createLmStudioProvider(opts: PresetOptions = {}): Provider {
  return createOpenAiCompatProvider({
    id: 'lmstudio',
    baseURL: opts.baseURL ?? 'http://localhost:1234/v1',
    apiKey: opts.apiKey ?? 'lmstudio',
    models: opts.models ?? [],
    ...(opts.headers ? { headers: opts.headers } : {}),
  });
}

// ── vLLM ───────────────────────────────────────────────────────────────────

export function createVllmProvider(opts: PresetOptions = {}): Provider {
  return createOpenAiCompatProvider({
    id: 'vllm',
    baseURL: opts.baseURL ?? 'http://localhost:8000/v1',
    apiKey: opts.apiKey ?? 'vllm',
    models: opts.models ?? [],
    ...(opts.headers ? { headers: opts.headers } : {}),
  });
}

// ── helpers ────────────────────────────────────────────────────────────────

function freeModel(id: string, displayName: string, contextWindow: number, maxOutputTokens: number): ModelInfo {
  return {
    id,
    displayName,
    contextWindow,
    maxOutputTokens,
    pricing: {
      // Local models — no per-token cost. Cost meter shows $0.
      inputPerMTok: 0,
      outputPerMTok: 0,
      cacheReadPerMTok: 0,
      cacheWritePerMTok: 0,
    },
    capabilities: {},
  };
}
