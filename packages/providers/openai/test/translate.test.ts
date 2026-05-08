import { test, expect } from 'bun:test';
import { translateRequest, translateStopReason } from '@/translate.ts';
import { ToolCallId } from '@polaris/core';

test('TS1 — dotted tool names are sanitized to OpenAI\'s allowed pattern', () => {
  // OpenAI's API rejects tool names that don't match ^[a-zA-Z0-9_-]+$.
  // Polaris uses dotted names (`fs.read`, `bash.run`); translate must
  // produce names the OpenAI API accepts.
  const r = translateRequest({
    messages: [{ role: 'user', content: 'go' }],
    tools: [
      {
        name: 'fs.read',
        description: 'Read a file',
        inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
        async execute() {
          return null;
        },
      },
      {
        name: 'bash.run',
        description: 'Run shell',
        inputSchema: { type: 'object', additionalProperties: false },
        async execute() {
          return null;
        },
      },
    ],
  });

  expect(r.tools?.length).toBe(2);
  for (const t of r.tools ?? []) {
    expect(t.name).toMatch(/^[a-zA-Z0-9_-]+$/);
  }
});

test('translateRequest — string user message', () => {
  const r = translateRequest({
    messages: [{ role: 'user', content: 'hello' }],
  });
  expect(r.input.length).toBe(1);
  expect(r.input[0]).toEqual({ role: 'user', content: 'hello' });
});

test('translateRequest — assistant tool-use becomes function_call item', () => {
  const r = translateRequest({
    messages: [
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'I will look that up.' },
          {
            type: 'tool-use',
            id: ToolCallId('call_1'),
            name: 'search',
            input: { q: 'test' },
          },
        ],
      },
    ],
  });
  // Order: assistant message with text, then function_call.
  expect(r.input.length).toBe(2);
  const first = r.input[0] as { role: string; content: unknown };
  expect(first.role).toBe('assistant');
  const second = r.input[1] as { type: string; call_id: string; name: string; arguments: string };
  expect(second.type).toBe('function_call');
  expect(second.call_id).toBe('call_1');
  expect(second.name).toBe('search');
  expect(JSON.parse(second.arguments)).toEqual({ q: 'test' });
});

test('translateRequest — tool-result becomes function_call_output item', () => {
  const r = translateRequest({
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'tool-result',
            toolCallId: ToolCallId('call_1'),
            output: 'hits found',
          },
        ],
      },
    ],
  });
  expect(r.input.length).toBe(1);
  const item = r.input[0] as { type: string; call_id: string; output: string };
  expect(item.type).toBe('function_call_output');
  expect(item.call_id).toBe('call_1');
  expect(item.output).toBe('hits found');
});

test('translateRequest — tools become function tool definitions', () => {
  const r = translateRequest({
    messages: [{ role: 'user', content: 'go' }],
    tools: [
      {
        name: 'search',
        description: 'Search the web',
        inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
        async execute() {
          return null;
        },
      },
    ],
  });
  expect(r.tools?.length).toBe(1);
  const t = r.tools?.[0];
  expect(t?.type).toBe('function');
  expect(t?.name).toBe('search');
  expect(t?.parameters).toEqual({ type: 'object', properties: { q: { type: 'string' } } });
});

test('translateRequest — system prompt becomes instructions', () => {
  const r = translateRequest({
    system: { text: 'you are helpful' },
    messages: [{ role: 'user', content: 'hi' }],
  });
  expect(r.instructions).toBe('you are helpful');
});

test('translateStopReason — known cases', () => {
  expect(translateStopReason('completed')).toBe('end-turn');
  expect(translateStopReason('max_output_tokens')).toBe('max-tokens');
  expect(translateStopReason('failed')).toBe('error');
  expect(translateStopReason(null)).toBe('end-turn');
});

test('translateRequest — tool parameters canonicalize required before properties (wire order)', () => {
  const r = translateRequest({
    messages: [{ role: 'user', content: 'go' }],
    tools: [
      {
        name: 'lookup',
        description: 'lookup',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
          additionalProperties: false,
        },
        async execute() {
          return null;
        },
      },
    ],
  });
  const wire = JSON.stringify(r.tools?.[0]?.parameters);
  expect(wire.indexOf('"required"')).toBeLessThan(wire.indexOf('"properties"'));
});
