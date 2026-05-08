import { test, expect } from 'bun:test';
import { translateRequest, translateStopReason } from '@/translate.ts';
import { ToolCallId } from '@polaris/core';

test('translateRequest — string user message', () => {
  const r = translateRequest({ messages: [{ role: 'user', content: 'hello' }] });
  expect(r.messages.length).toBe(1);
  expect(r.messages[0]).toEqual({
    role: 'user',
    content: [{ type: 'text', text: 'hello' }],
  });
});

test('translateRequest — assistant interleaved text + tool_use preserves order', () => {
  const r = translateRequest({
    messages: [
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Looking that up.' },
          {
            type: 'tool-use',
            id: ToolCallId('toolu_1'),
            name: 'search',
            input: { q: 'test' },
          },
          { type: 'text', text: 'Done.' },
        ],
      },
    ],
  });
  expect(r.messages.length).toBe(1);
  const blocks = r.messages[0]?.content;
  expect(blocks?.[0]?.type).toBe('text');
  expect(blocks?.[1]?.type).toBe('tool_use');
  expect(blocks?.[2]?.type).toBe('text');
});

test('translateRequest — tool-result becomes tool_result block in user message', () => {
  const r = translateRequest({
    messages: [
      {
        role: 'user',
        content: [
          { type: 'tool-result', toolCallId: ToolCallId('toolu_1'), output: 'hits' },
        ],
      },
    ],
  });
  expect(r.messages.length).toBe(1);
  const block = r.messages[0]?.content[0];
  if (block && block.type === 'tool_result') {
    expect(block.tool_use_id).toBe('toolu_1');
    expect(block.content).toBe('hits');
  } else {
    throw new Error('expected tool_result block');
  }
});

test('translateRequest — system prompt becomes top-level system block array', () => {
  const r = translateRequest({
    system: { text: 'you are helpful' },
    messages: [{ role: 'user', content: 'hi' }],
  });
  expect(r.system).toBeDefined();
  expect(r.system?.[0]?.text).toBe('you are helpful');
});

test('translateRequest — system prompt cache control round-trips', () => {
  const r = translateRequest({
    system: { text: 'big static prompt', cache: { type: 'ephemeral', ttl: '1h' } },
    messages: [{ role: 'user', content: 'hi' }],
  });
  expect(r.system?.[0]?.cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
});

test('translateRequest — tools list is forwarded with input_schema', () => {
  const r = translateRequest({
    messages: [{ role: 'user', content: 'go' }],
    tools: [
      {
        name: 'search',
        description: 'Search',
        inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
        async execute() {
          return null;
        },
      },
    ],
  });
  expect(r.tools?.length).toBe(1);
  expect(r.tools?.[0]?.name).toBe('search');
  expect(r.tools?.[0]?.input_schema).toEqual({
    type: 'object',
    properties: { q: { type: 'string' } },
  });
});

test('translateRequest — tool input_schema canonicalizes required before properties (wire order)', () => {
  const r = translateRequest({
    messages: [{ role: 'user', content: 'go' }],
    tools: [
      {
        name: 'search',
        description: 'search',
        capabilities: [],
        inputSchema: {
          type: 'object',
          properties: { q: { type: 'string' } },
          required: ['q'],
          additionalProperties: false,
        },
        async execute() {
          return null;
        },
      },
    ],
  });
  // The wire output order matters: provider receives JSON in this exact order.
  const wire = JSON.stringify(r.tools?.[0]?.input_schema);
  expect(wire.indexOf('"required"')).toBeLessThan(wire.indexOf('"properties"'));
});

test('translateStopReason — known cases', () => {
  expect(translateStopReason('end_turn')).toBe('end-turn');
  expect(translateStopReason('tool_use')).toBe('tool-use');
  expect(translateStopReason('max_tokens')).toBe('max-tokens');
  expect(translateStopReason('stop_sequence')).toBe('stop-sequence');
  expect(translateStopReason('refusal')).toBe('refusal');
  expect(translateStopReason('pause_turn')).toBe('pause-turn');
  expect(translateStopReason(null)).toBe('end-turn');
  expect(translateStopReason('something_new')).toBe('end-turn');
});
