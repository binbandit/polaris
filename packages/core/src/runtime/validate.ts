/**
 * Tiny JSON Schema 2020-12 validator — enough for tool input validation,
 * not a full draft implementation. Keeps the engine free of heavyweight
 * validator deps; plugin authors who want stricter validation can run their
 * own check inside execute().
 *
 * Supports: type, properties, required, additionalProperties, enum, const,
 * minimum, maximum, minLength, maxLength, pattern, minItems, maxItems,
 * items (single schema), oneOf, anyOf, allOf, $ref (only local #/...).
 */
import type { JSONSchema } from '../types/tool.ts';

export type ValidateResult = { ok: true } | { ok: false; error: string; path: string };

export function validateJsonSchema(schema: JSONSchema, value: unknown): ValidateResult {
  const root = schema;
  const ctx: Ctx = { root, path: '$' };
  const err = check(schema, value, ctx);
  return err ? { ok: false, error: err.message, path: err.path } : { ok: true };
}

interface Ctx {
  readonly root: JSONSchema;
  path: string;
}

interface Fail {
  message: string;
  path: string;
}

function check(schema: JSONSchema, value: unknown, ctx: Ctx): Fail | null {
  if (typeof schema !== 'object' || schema === null) return null;
  const s = schema as Record<string, unknown>;

  if (typeof s.$ref === 'string') {
    const resolved = resolveRef(ctx.root, s.$ref);
    if (!resolved) return fail(ctx, `unresolvable $ref ${s.$ref}`);
    return check(resolved, value, ctx);
  }

  if (Array.isArray(s.allOf)) {
    for (const sub of s.allOf as JSONSchema[]) {
      const e = check(sub, value, ctx);
      if (e) return e;
    }
  }
  if (Array.isArray(s.anyOf)) {
    const errs: Fail[] = [];
    let any = false;
    for (const sub of s.anyOf as JSONSchema[]) {
      const e = check(sub, value, { ...ctx });
      if (!e) {
        any = true;
        break;
      }
      errs.push(e);
    }
    if (!any) return fail(ctx, `no anyOf matched: ${errs.map((e) => e.message).join('; ')}`);
  }
  if (Array.isArray(s.oneOf)) {
    let matches = 0;
    for (const sub of s.oneOf as JSONSchema[]) {
      if (!check(sub, value, { ...ctx })) matches++;
      if (matches > 1) return fail(ctx, 'oneOf matched more than once');
    }
    if (matches === 0) return fail(ctx, 'no oneOf matched');
  }

  if ('const' in s && !deepEq(value, s.const)) {
    return fail(ctx, `must equal ${JSON.stringify(s.const)}`);
  }
  if (Array.isArray(s.enum) && !(s.enum as unknown[]).some((v) => deepEq(v, value))) {
    return fail(ctx, `must be one of ${JSON.stringify(s.enum)}`);
  }

  const t = s.type;
  if (typeof t === 'string') {
    const e = checkType(t, value, ctx);
    if (e) return e;
  } else if (Array.isArray(t)) {
    if (!t.some((tt) => !checkType(tt as string, value, { ...ctx }))) {
      return fail(ctx, `expected one of ${t.join(', ')}`);
    }
  }

  if (typeof value === 'string') {
    if (typeof s.minLength === 'number' && value.length < s.minLength)
      return fail(ctx, `minLength ${s.minLength}`);
    if (typeof s.maxLength === 'number' && value.length > s.maxLength)
      return fail(ctx, `maxLength ${s.maxLength}`);
    if (typeof s.pattern === 'string' && !new RegExp(s.pattern).test(value))
      return fail(ctx, `pattern ${s.pattern}`);
  }

  if (typeof value === 'number') {
    if (typeof s.minimum === 'number' && value < s.minimum)
      return fail(ctx, `minimum ${s.minimum}`);
    if (typeof s.maximum === 'number' && value > s.maximum)
      return fail(ctx, `maximum ${s.maximum}`);
  }

  if (Array.isArray(value)) {
    if (typeof s.minItems === 'number' && value.length < s.minItems)
      return fail(ctx, `minItems ${s.minItems}`);
    if (typeof s.maxItems === 'number' && value.length > s.maxItems)
      return fail(ctx, `maxItems ${s.maxItems}`);
    if (typeof s.items === 'object' && s.items !== null) {
      for (let i = 0; i < value.length; i++) {
        const e = check(s.items as JSONSchema, value[i], { ...ctx, path: `${ctx.path}[${i}]` });
        if (e) return e;
      }
    }
  }

  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    const props = (s.properties as Record<string, JSONSchema> | undefined) ?? {};
    const required = (s.required as string[] | undefined) ?? [];
    for (const r of required) {
      if (!(r in obj)) return fail(ctx, `missing required property '${r}'`);
    }
    for (const [k, v] of Object.entries(obj)) {
      const sub = props[k];
      if (sub) {
        const e = check(sub, v, { ...ctx, path: `${ctx.path}.${k}` });
        if (e) return e;
      } else if (s.additionalProperties === false) {
        return fail(ctx, `unexpected property '${k}'`);
      } else if (typeof s.additionalProperties === 'object' && s.additionalProperties !== null) {
        const e = check(s.additionalProperties as JSONSchema, v, {
          ...ctx,
          path: `${ctx.path}.${k}`,
        });
        if (e) return e;
      }
    }
  }

  return null;
}

function checkType(type: string, value: unknown, ctx: Ctx): Fail | null {
  switch (type) {
    case 'string':
      return typeof value === 'string' ? null : fail(ctx, 'expected string');
    case 'number':
      return typeof value === 'number' ? null : fail(ctx, 'expected number');
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
        ? null
        : fail(ctx, 'expected integer');
    case 'boolean':
      return typeof value === 'boolean' ? null : fail(ctx, 'expected boolean');
    case 'null':
      return value === null ? null : fail(ctx, 'expected null');
    case 'array':
      return Array.isArray(value) ? null : fail(ctx, 'expected array');
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? null
        : fail(ctx, 'expected object');
    default:
      return null;
  }
}

function resolveRef(root: JSONSchema, ref: string): JSONSchema | null {
  if (!ref.startsWith('#/')) return null;
  const parts = ref.slice(2).split('/');
  let cur: unknown = root;
  for (const p of parts) {
    if (typeof cur !== 'object' || cur === null) return null;
    cur = (cur as Record<string, unknown>)[decodeURIComponent(p)];
  }
  return cur as JSONSchema | null;
}

function deepEq(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEq(v, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) =>
      deepEq((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    );
  }
  return false;
}

function fail(ctx: Ctx, message: string): Fail {
  return { message, path: ctx.path };
}
