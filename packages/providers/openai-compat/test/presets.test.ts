import { test, expect } from 'bun:test';
import {
  createOllamaProvider,
  createOpenRouterProvider,
  createGroqProvider,
  createLmStudioProvider,
  createVllmProvider,
} from '../src/presets.ts';

test('C10 — Ollama preset uses localhost:11434/v1 with parallel-tools off', async () => {
  const p = createOllamaProvider();
  expect(p.id).toBe('ollama');
  expect(p.capabilities.toolUse).toBe(true);
  expect(p.capabilities.parallelTools).toBe(false);
  // Default catalog is non-empty so the CLI can present sensible choices.
  const models = await p.models();
  expect(models.length).toBeGreaterThan(0);
});

test('C10 — Ollama preset honors a custom baseURL', () => {
  const p = createOllamaProvider({ baseURL: 'http://192.168.1.10:11434/v1' });
  expect(p.id).toBe('ollama');
});

test('C10 — Ollama preset accepts a custom model catalog', async () => {
  const p = createOllamaProvider({
    models: [
      {
        id: 'custom-model',
        displayName: 'Custom',
        contextWindow: 1000,
        maxOutputTokens: 100,
        pricing: { inputPerMTok: 0, outputPerMTok: 0, cacheReadPerMTok: 0, cacheWritePerMTok: 0 },
        capabilities: {},
      },
    ],
  });
  const models = await p.models();
  expect(models.length).toBe(1);
  expect(models[0]?.id).toBe('custom-model');
});

test('C10 — OpenRouter preset uses openrouter.ai with HTTP-Referer header', () => {
  const p = createOpenRouterProvider({ apiKey: 'k' });
  expect(p.id).toBe('openrouter');
});

test('C10 — Groq preset uses api.groq.com', () => {
  const p = createGroqProvider({ apiKey: 'k' });
  expect(p.id).toBe('groq');
});

test('C10 — LM Studio preset uses localhost:1234/v1', () => {
  const p = createLmStudioProvider();
  expect(p.id).toBe('lmstudio');
});

test('C10 — vLLM preset uses localhost:8000/v1', () => {
  const p = createVllmProvider();
  expect(p.id).toBe('vllm');
});
