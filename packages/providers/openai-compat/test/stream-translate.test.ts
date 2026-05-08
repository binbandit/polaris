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

test('TS2 — sanitized tool name in chunk maps back to dotted Polaris name', async () => {
  const out = await collect(
    translateEvents(
      events(
        {
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'c1',
                    type: 'function',
                    function: { name: 'fs__DOT__read', arguments: '' },
                  },
                ],
              },
            },
          ],
        },
        { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
      ),
      'm',
      { dotMap: new Map([['fs__DOT__read', 'fs.read']]) },
    ),
  );
  const start = out.find((e) => e.type === 'tool-call-start');
  expect(start).toBeDefined();
  if (start?.type === 'tool-call-start') {
    expect(start.name).toBe('fs.read');
  }
});

test('C8 — usage parses cached tokens out of input total', async () => {
  const out = await collect(
    translateEvents(
      events({
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 40,
          total_tokens: 140,
          prompt_tokens_details: { cached_tokens: 30 },
        },
      }),
      'm',
    ),
  );
  const usage = out.find((e) => e.type === 'usage');
  if (usage?.type === 'usage') {
    expect(usage.usage.inputTokens).toBe(70); // 100 prompt - 30 cached
    expect(usage.usage.cacheReadInputTokens).toBe(30);
    expect(usage.usage.outputTokens).toBe(40);
    expect(usage.usage.totalTokens).toBe(140);
  }
});

test('C7 — tool-call lifecycle: id+name on first chunk → arg deltas → end on finish', async () => {
  const out = await collect(
    translateEvents(
      events(
        // First tool-call delta carries the id, type, and name.
        {
          id: 'cmpl_1',
          model: 'llama-3',
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  { index: 0, id: 'call_42', type: 'function', function: { name: 'search', arguments: '' } },
                ],
              },
            },
          ],
        },
        // Subsequent chunks carry only the arguments delta.
        {
          id: 'cmpl_1',
          choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"q":' } }] } }],
        },
        {
          id: 'cmpl_1',
          choices: [
            { index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"test"}' } }] } },
          ],
        },
        // Finish reason 'tool_calls' closes the message.
        {
          id: 'cmpl_1',
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
          usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
        },
      ),
      'llama-3',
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
  // C9: finish_reason='tool_calls' yields stopReason='tool-use'.
  const stop = out.find((e) => e.type === 'message-end');
  if (stop?.type === 'message-end') {
    expect(stop.stopReason).toBe('tool-use');
  }
});

test('C6 — text deltas from choices[0].delta.content', async () => {
  const out = await collect(
    translateEvents(
      events(
        { id: 'cmpl_1', model: 'llama-3', choices: [{ index: 0, delta: { content: 'hello' } }] },
        { id: 'cmpl_1', model: 'llama-3', choices: [{ index: 0, delta: { content: ' world' } }] },
        {
          id: 'cmpl_1',
          model: 'llama-3',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        },
      ),
      'llama-3',
    ),
  );
  expect(out[0]?.type).toBe('message-start');
  expect(out[1]).toEqual({ type: 'text-delta', text: 'hello' });
  expect(out[2]).toEqual({ type: 'text-delta', text: ' world' });
  const end = out.find((e) => e.type === 'message-end');
  expect(end).toBeDefined();
  if (end?.type === 'message-end') {
    expect(end.stopReason).toBe('end-turn');
    expect(end.usage.totalTokens).toBe(15);
  }
});
