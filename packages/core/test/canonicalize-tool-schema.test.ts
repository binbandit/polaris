import { test, expect } from 'bun:test';
import { canonicalizeToolSchema } from '@/types/tool.ts';

test('CTS1 — required precedes properties in the canonical key order', () => {
  const input = {
    type: 'object',
    properties: { path: { type: 'string' }, offset: { type: 'integer' } },
    additionalProperties: false,
    required: ['path'],
  } as const;
  const out = canonicalizeToolSchema(input);
  // Wire order is the keys you'd see in JSON.stringify.
  const keys = Object.keys(out);
  const reqIdx = keys.indexOf('required');
  const propsIdx = keys.indexOf('properties');
  expect(reqIdx).toBeGreaterThanOrEqual(0);
  expect(propsIdx).toBeGreaterThanOrEqual(0);
  expect(reqIdx).toBeLessThan(propsIdx);
});

test('CTS2 — type comes first when present', () => {
  const out = canonicalizeToolSchema({
    properties: { x: { type: 'string' } },
    required: ['x'],
    type: 'object',
  });
  expect(Object.keys(out)[0]).toBe('type');
});

test('CTS3 — preserves all values byte-equivalently (deep equality holds)', () => {
  const input = {
    type: 'object',
    properties: { a: { type: 'integer', minimum: 0 } },
    required: ['a'],
    additionalProperties: false,
    description: 'hello',
  };
  const out = canonicalizeToolSchema(input);
  expect(out).toEqual(input);
});

test('CTS4 — schemas without `required` still serialize cleanly', () => {
  const input = { type: 'object', properties: { x: { type: 'string' } } };
  const out = canonicalizeToolSchema(input);
  expect(Object.keys(out)).toEqual(['type', 'properties']);
});

test('CTS5 — recursively canonicalizes nested object schemas (properties values)', () => {
  const input = {
    type: 'object',
    properties: {
      nested: {
        type: 'object',
        properties: { inner: { type: 'string' } },
        required: ['inner'],
      },
    },
    required: ['nested'],
  };
  const out = canonicalizeToolSchema(input);
  const nested = (out.properties as Record<string, Record<string, unknown>>).nested!;
  const nestedKeys = Object.keys(nested);
  expect(nestedKeys.indexOf('required')).toBeLessThan(nestedKeys.indexOf('properties'));
});

test('CTS6 — non-object inputs and arrays pass through unchanged', () => {
  expect(canonicalizeToolSchema(null as unknown as Record<string, unknown>)).toBe(
    null as unknown as Record<string, unknown>,
  );
  expect(canonicalizeToolSchema('string' as unknown as Record<string, unknown>)).toBe(
    'string' as unknown as Record<string, unknown>,
  );
  const arr = [1, 2, 3] as unknown as Record<string, unknown>;
  expect(canonicalizeToolSchema(arr)).toBe(arr);
});
