import { test, expect } from 'bun:test';
import { translateRequest } from '../src/translate.ts';

test('C1 — string user message round-trips as a user message', () => {
  const r = translateRequest({
    messages: [{ role: 'user', content: 'hello' }],
  });
  expect(r.messages).toEqual([{ role: 'user', content: 'hello' }]);
});
