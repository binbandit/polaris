import { test, expect } from 'bun:test';
import { validateJsonSchema } from '../src/index.ts';

test('V1 — empty schema accepts anything', () => {
  expect(validateJsonSchema({}, 42).ok).toBe(true);
  expect(validateJsonSchema({}, 'hi').ok).toBe(true);
  expect(validateJsonSchema({}, null).ok).toBe(true);
});

test('V2 — type: string', () => {
  const s = { type: 'string' };
  expect(validateJsonSchema(s, 'hi').ok).toBe(true);
  expect(validateJsonSchema(s, 42).ok).toBe(false);
});

test('V3 — type: integer rejects floats', () => {
  const s = { type: 'integer' };
  expect(validateJsonSchema(s, 42).ok).toBe(true);
  expect(validateJsonSchema(s, 1.5).ok).toBe(false);
});

test('V4 — required properties', () => {
  const schema = {
    type: 'object',
    properties: { name: { type: 'string' } },
    required: ['name'],
  };
  expect(validateJsonSchema(schema, { name: 'x' }).ok).toBe(true);
  expect(validateJsonSchema(schema, {}).ok).toBe(false);
});

test('V5 — additionalProperties: false rejects extra keys', () => {
  const schema = {
    type: 'object',
    properties: { name: { type: 'string' } },
    additionalProperties: false,
  };
  expect(validateJsonSchema(schema, { name: 'x' }).ok).toBe(true);
  const r = validateJsonSchema(schema, { name: 'x', extra: 1 });
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error).toContain('extra');
});

test('V6 — enum constrains the allowed values', () => {
  const schema = { enum: ['a', 'b', 'c'] };
  expect(validateJsonSchema(schema, 'a').ok).toBe(true);
  expect(validateJsonSchema(schema, 'z').ok).toBe(false);
});

test('V7 — string minLength/maxLength/pattern', () => {
  const schema = { type: 'string', minLength: 2, maxLength: 4, pattern: '^[a-z]+$' };
  expect(validateJsonSchema(schema, 'ab').ok).toBe(true);
  expect(validateJsonSchema(schema, 'a').ok).toBe(false);
  expect(validateJsonSchema(schema, 'abcde').ok).toBe(false);
  expect(validateJsonSchema(schema, 'A1').ok).toBe(false);
});

test('V8 — number minimum/maximum', () => {
  const schema = { type: 'number', minimum: 0, maximum: 100 };
  expect(validateJsonSchema(schema, 50).ok).toBe(true);
  expect(validateJsonSchema(schema, -1).ok).toBe(false);
  expect(validateJsonSchema(schema, 101).ok).toBe(false);
});

test('V9 — array items + min/maxItems', () => {
  const schema = { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 };
  expect(validateJsonSchema(schema, ['a']).ok).toBe(true);
  expect(validateJsonSchema(schema, []).ok).toBe(false);
  expect(validateJsonSchema(schema, ['a', 'b', 'c', 'd']).ok).toBe(false);
  expect(validateJsonSchema(schema, ['a', 1]).ok).toBe(false);
});

test('V10 — anyOf accepts matches against any branch', () => {
  const schema = { anyOf: [{ type: 'string' }, { type: 'number' }] };
  expect(validateJsonSchema(schema, 'hi').ok).toBe(true);
  expect(validateJsonSchema(schema, 42).ok).toBe(true);
  expect(validateJsonSchema(schema, true).ok).toBe(false);
});

test('V11 — oneOf rejects when more than one branch matches', () => {
  // string + 'enum string' both match 'hi'.
  const schema = { oneOf: [{ type: 'string' }, { enum: ['hi'] }] };
  const r = validateJsonSchema(schema, 'hi');
  expect(r.ok).toBe(false);
});

test('V12 — local $ref resolves', () => {
  const schema = {
    type: 'object',
    properties: { kid: { $ref: '#/definitions/Item' } },
    required: ['kid'],
    definitions: {
      Item: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    },
  };
  expect(validateJsonSchema(schema, { kid: { id: 1 } }).ok).toBe(true);
  expect(validateJsonSchema(schema, { kid: { id: 'no' } }).ok).toBe(false);
});

test('V13 — nested error path is included for navigation', () => {
  const schema = {
    type: 'object',
    properties: {
      user: {
        type: 'object',
        properties: { age: { type: 'integer' } },
        required: ['age'],
      },
    },
    required: ['user'],
  };
  const r = validateJsonSchema(schema, { user: { age: 'no' } });
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.path).toContain('user');
  }
});
