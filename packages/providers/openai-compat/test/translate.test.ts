import { test, expect } from 'bun:test';
import { translateRequest } from '@/translate.ts';
import { ToolCallId } from '@polaris/core';

test('TS1 — dotted tool names sanitized to ^[a-zA-Z0-9_-]+$ pattern', () => {
  const r = translateRequest({
    messages: [{ role: 'user', content: 'go' }],
    tools: [
      {
        name: 'fs.read',
        description: 'Read a file',
        inputSchema: { type: 'object', additionalProperties: false },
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
    expect(t.function.name).toMatch(/^[a-zA-Z0-9_-]+$/);
  }
  // Dot map records the reverse mapping for each sanitized name.
  expect(r.dotMap.size).toBe(2);
});

test('C1 — string user message round-trips as a user message', () => {
  const r = translateRequest({
    messages: [{ role: 'user', content: 'hello' }],
  });
  expect(r.messages).toEqual([{ role: 'user', content: 'hello' }]);
});

import { translateStopReason } from '@/translate.ts';

test('C5 — stop reason mapping', () => {
  // 'stop' (model finished naturally) → end-turn
  expect(translateStopReason('stop')).toBe('end-turn');
  // 'length' (truncated) → max-tokens
  expect(translateStopReason('length')).toBe('max-tokens');
  // 'tool_calls' (more work to do) → tool-use; agent loop continues
  expect(translateStopReason('tool_calls')).toBe('tool-use');
  // 'function_call' is the legacy spelling — keep parity
  expect(translateStopReason('function_call')).toBe('tool-use');
  // 'content_filter' → refusal so the loop stops cleanly
  expect(translateStopReason('content_filter')).toBe('refusal');
  // unknown / null → end-turn (safe default; loop terminates)
  expect(translateStopReason(null)).toBe('end-turn');
  expect(translateStopReason('something_new')).toBe('end-turn');
});

test('C4 — tools list becomes the function-tool array', () => {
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
  expect(t?.function.name).toBe('search');
  expect(t?.function.description).toBe('Search the web');
  expect(t?.function.parameters).toEqual({ type: 'object', properties: { q: { type: 'string' } } });
});

test('C4b — system prompt becomes the leading system message', () => {
  const r = translateRequest({
    system: { text: 'you are a helpful agent' },
    messages: [{ role: 'user', content: 'hi' }],
  });
  expect(r.messages[0]).toEqual({ role: 'system', content: 'you are a helpful agent' });
});

test('C3 — tool-result becomes a tool role message tagged with tool_call_id', () => {
  const r = translateRequest({
    messages: [
      {
        role: 'user',
        content: [
          { type: 'tool-result', toolCallId: ToolCallId('call_42'), output: 'hits found' },
        ],
      },
    ],
  });
  expect(r.messages.length).toBe(1);
  const m = r.messages[0] as { role: string; content: string; tool_call_id: string };
  expect(m.role).toBe('tool');
  expect(m.tool_call_id).toBe('call_42');
  expect(m.content).toBe('hits found');
});

test('C2 — assistant tool-use becomes a tool_calls field on the assistant message', () => {
  const r = translateRequest({
    messages: [
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Looking that up.' },
          {
            type: 'tool-use',
            id: ToolCallId('call_42'),
            name: 'search',
            input: { q: 'test' },
          },
        ],
      },
    ],
  });
  expect(r.messages.length).toBe(1);
  const m = r.messages[0] as {
    role: string;
    content: string | null;
    tool_calls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
  };
  expect(m.role).toBe('assistant');
  expect(m.content).toBe('Looking that up.');
  expect(m.tool_calls?.length).toBe(1);
  expect(m.tool_calls?.[0]?.id).toBe('call_42');
  expect(m.tool_calls?.[0]?.type).toBe('function');
  expect(m.tool_calls?.[0]?.function.name).toBe('search');
  expect(JSON.parse(m.tool_calls?.[0]?.function.arguments ?? '{}')).toEqual({ q: 'test' });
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
  const wire = JSON.stringify(r.tools?.[0]?.function.parameters);
  expect(wire.indexOf('"required"')).toBeLessThan(wire.indexOf('"properties"'));
});
