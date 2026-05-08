import { test, expect } from 'bun:test';
import { translateEvents } from '../src/provider.ts';

async function* events(...e: unknown[]): AsyncIterable<never> {
  for (const x of e) yield x as never;
}

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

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
