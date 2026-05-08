import { test, expect } from 'bun:test';
import { translateEvents } from '@/provider.ts';

async function* events(...e: unknown[]): AsyncIterable<never> {
  for (const x of e) yield x as never;
}

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

test('translateEvents — message_start emits message-start + initial usage', async () => {
  const out = await collect(
    translateEvents(
      events({
        type: 'message_start',
        index: 0,
        message: {
          id: 'msg_1',
          model: 'claude-sonnet-4-6',
          usage: { input_tokens: 100, output_tokens: 0 },
        },
      }),
      'claude-sonnet-4-6',
    ),
  );
  expect(out[0]?.type).toBe('message-start');
  expect(out[1]?.type).toBe('usage');
});

test('translateEvents — text deltas pass through', async () => {
  const out = await collect(
    translateEvents(
      events(
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hello' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ' world' } },
      ),
      'claude-sonnet-4-6',
    ),
  );
  expect(out).toEqual([
    { type: 'text-delta', text: 'hello' },
    { type: 'text-delta', text: ' world' },
  ]);
});

test('translateEvents — thinking deltas + signature pass through', async () => {
  const out = await collect(
    translateEvents(
      events(
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'signature_delta', signature: 'sig_xyz' },
        },
      ),
      'claude-opus-4-7',
    ),
  );
  expect(out[0]).toEqual({ type: 'thinking-delta', text: 'hmm' });
  expect(out[1]).toEqual({ type: 'thinking-signature', signature: 'sig_xyz' });
});

test('translateEvents — tool-use block: start, JSON deltas, end with parsed input', async () => {
  const out = await collect(
    translateEvents(
      events(
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'toolu_1', name: 'search' },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: '{"q":' },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: '"test"}' },
        },
        { type: 'content_block_stop', index: 0 },
      ),
      'claude-sonnet-4-6',
    ),
  );
  const start = out.find((e) => e.type === 'tool-call-start');
  expect(start?.type).toBe('tool-call-start');
  if (start?.type === 'tool-call-start') {
    expect(String(start.id)).toBe('toolu_1');
    expect(start.name).toBe('search');
  }
  const deltas = out.filter((e) => e.type === 'tool-call-delta');
  expect(deltas.length).toBe(2);
  const end = out.find((e) => e.type === 'tool-call-end');
  expect(end).toBeDefined();
  if (end?.type === 'tool-call-end') {
    expect(end.input).toEqual({ q: 'test' });
  }
});

test('translateEvents — message_delta with stop_reason emits message-end', async () => {
  const out = await collect(
    translateEvents(
      events({
        type: 'message_delta',
        index: 0,
        delta: { stop_reason: 'tool_use' },
        usage: { output_tokens: 42 },
      }),
      'claude-sonnet-4-6',
    ),
  );
  const end = out.find((e) => e.type === 'message-end');
  expect(end).toBeDefined();
  if (end?.type === 'message-end') {
    expect(end.stopReason).toBe('tool-use');
  }
});

test('translateEvents — unknown event type is preserved as provider-raw', async () => {
  const out = await collect(
    translateEvents(
      events({ type: 'response.unknown_future_event', index: 0 }),
      'claude-sonnet-4-6',
    ),
  );
  expect(out[0]?.type).toBe('provider-raw');
});

test('translateEvents — usage tracks cache read/write breakdown', async () => {
  const out = await collect(
    translateEvents(
      events(
        {
          type: 'message_start',
          index: 0,
          message: {
            id: 'msg_1',
            model: 'claude-sonnet-4-6',
            usage: {
              input_tokens: 100,
              output_tokens: 0,
              cache_read_input_tokens: 30,
              cache_creation_input_tokens: 50,
            },
          },
        },
      ),
      'claude-sonnet-4-6',
    ),
  );
  const usage = out.find((e) => e.type === 'usage');
  if (usage?.type === 'usage') {
    expect(usage.usage.inputTokens).toBe(100);
    expect(usage.usage.cacheReadInputTokens).toBe(30);
    expect(usage.usage.cacheWriteInputTokens).toBe(50);
  }
});
