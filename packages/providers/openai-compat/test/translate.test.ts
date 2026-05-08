import { test, expect } from 'bun:test';
import { translateRequest } from '../src/translate.ts';
import { ToolCallId } from '@polaris/core';

test('C1 — string user message round-trips as a user message', () => {
  const r = translateRequest({
    messages: [{ role: 'user', content: 'hello' }],
  });
  expect(r.messages).toEqual([{ role: 'user', content: 'hello' }]);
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
