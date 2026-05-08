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

test('TS2 — function_call name comes back sanitized; translator maps it back', async () => {
  // The provider sent `fs_read` (sanitized) on the request. OpenAI
  // echoes that name back on the function_call. The agent loop needs
  // the original Polaris name (`fs.read`) so it can look up the tool
  // in the registry.
  const out = await collect(
    translateEvents(
      events(
        { type: 'response.created', response: { id: 'r', model: 'gpt-5.5' } },
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: { type: 'function_call', call_id: 'c1', name: 'fs_read' },
        },
        {
          type: 'response.function_call_arguments.done',
          output_index: 0,
          arguments: '{"path":"a.ts"}',
        },
        {
          type: 'response.completed',
          response: {
            status: 'completed',
            output: [{ type: 'function_call' }],
            usage: { input_tokens: 5, output_tokens: 5, total_tokens: 10 },
          },
        },
      ),
      'gpt-5.5',
      // Caller passes the forward-mapping the request used.
      { dotMap: new Map([['fs_read', 'fs.read']]) },
    ),
  );

  const start = out.find((e) => e.type === 'tool-call-start');
  expect(start).toBeDefined();
  if (start?.type === 'tool-call-start') {
    expect(start.name).toBe('fs.read');
  }
});

test('translateEvents — text-only response', async () => {
  const out = await collect(
    translateEvents(
      events(
        { type: 'response.created', response: { id: 'r_1', model: 'gpt-5.5' } },
        { type: 'response.output_text.delta', delta: 'hello' },
        { type: 'response.output_text.delta', delta: ' world' },
        {
          type: 'response.completed',
          response: {
            id: 'r_1',
            model: 'gpt-5.5',
            status: 'completed',
            output: [],
            usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
          },
        },
      ),
      'gpt-5.5',
    ),
  );

  expect(out[0]?.type).toBe('message-start');
  expect(out[1]).toEqual({ type: 'text-delta', text: 'hello' });
  expect(out[2]).toEqual({ type: 'text-delta', text: ' world' });
  // usage event then message-end
  expect(out.find((e) => e.type === 'usage')).toBeDefined();
  const end = out.find((e) => e.type === 'message-end');
  expect(end).toBeDefined();
  if (end?.type === 'message-end') {
    expect(end.stopReason).toBe('end-turn');
    expect(end.usage.totalTokens).toBe(15);
  }
});

test('translateEvents — tool call sequence yields start/delta/end with stable id', async () => {
  const out = await collect(
    translateEvents(
      events(
        { type: 'response.created', response: { id: 'r', model: 'gpt-5.5' } },
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: { type: 'function_call', call_id: 'call_42', name: 'search' },
        },
        {
          type: 'response.function_call_arguments.delta',
          output_index: 0,
          delta: '{"q":',
        },
        {
          type: 'response.function_call_arguments.delta',
          output_index: 0,
          delta: '"test"}',
        },
        {
          type: 'response.function_call_arguments.done',
          output_index: 0,
          arguments: '{"q":"test"}',
        },
        {
          type: 'response.completed',
          response: {
            status: 'completed',
            output: [{ type: 'function_call' }],
            usage: { input_tokens: 5, output_tokens: 5, total_tokens: 10 },
          },
        },
      ),
      'gpt-5.5',
    ),
  );

  const start = out.find((e) => e.type === 'tool-call-start');
  expect(start).toBeDefined();
  if (start?.type === 'tool-call-start') {
    expect(String(start.id)).toBe('call_42');
    expect(start.name).toBe('search');
  }
  const deltas = out.filter((e) => e.type === 'tool-call-delta');
  expect(deltas.length).toBe(2);
  const end = out.find((e) => e.type === 'tool-call-end');
  expect(end).toBeDefined();
  if (end?.type === 'tool-call-end') {
    expect(end.input).toEqual({ q: 'test' });
  }
  // Trailing function_call in output → stopReason='tool-use'
  const final = out.find((e) => e.type === 'message-end');
  if (final?.type === 'message-end') {
    expect(final.stopReason).toBe('tool-use');
  }
});

test('translateEvents — reasoning summary maps to thinking-delta', async () => {
  const out = await collect(
    translateEvents(
      events(
        { type: 'response.reasoning_summary_text.delta', delta: 'I should consider' },
        { type: 'response.reasoning_text.delta', delta: ' the options' },
      ),
      'gpt-5.5',
    ),
  );
  expect(out.length).toBe(2);
  expect(out[0]).toEqual({ type: 'thinking-delta', text: 'I should consider' });
  expect(out[1]).toEqual({ type: 'thinking-delta', text: ' the options' });
});

test('translateEvents — failed response yields error event', async () => {
  const out = await collect(
    translateEvents(
      events({ type: 'response.failed', response: { error: { message: 'rate limit' } } }),
      'gpt-5.5',
    ),
  );
  expect(out.length).toBe(1);
  if (out[0]?.type === 'error') {
    expect(out[0].error.message).toBe('rate limit');
  }
});

test('translateEvents — usage tracks cached + reasoning tokens', async () => {
  const out = await collect(
    translateEvents(
      events({
        type: 'response.completed',
        response: {
          status: 'completed',
          usage: {
            input_tokens: 100,
            output_tokens: 50,
            total_tokens: 150,
            input_tokens_details: { cached_tokens: 30 },
            output_tokens_details: { reasoning_tokens: 20 },
          },
        },
      }),
      'gpt-5.5',
    ),
  );
  const u = out.find((e) => e.type === 'usage');
  if (u?.type === 'usage') {
    expect(u.usage.inputTokens).toBe(70); // 100 - 30 cached
    expect(u.usage.cacheReadInputTokens).toBe(30);
    expect(u.usage.outputTokens).toBe(50);
    expect(u.usage.reasoningTokens).toBe(20);
  }
});
