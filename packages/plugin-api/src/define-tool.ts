import type { JSONSchema, ToolDef } from '@polaris/core';

/**
 * Ergonomic tool factory. Identity at runtime; serves as the type-inference
 * anchor at author time, so authors get full intellisense on `input` from the
 * schema without ceremony.
 *
 * For maximum ergonomics, plugin authors using Zod can do:
 *
 *   import { z } from 'zod';
 *   import { defineTool } from '@polaris/plugin-api';
 *
 *   const Args = z.object({ path: z.string() });
 *   defineTool({
 *     name: 'fs.read',
 *     description: 'Read a file',
 *     inputSchema: z.toJSONSchema(Args),
 *     async execute(input) {
 *       const args = Args.parse(input);  // narrowed
 *     },
 *   });
 */
export function defineTool<I = unknown, O = unknown>(def: ToolDef<I, O>): ToolDef<I, O> {
  return def;
}

/** Helper: promote a Zod schema (any v4 schema with `.toJSONSchema()`) to JSONSchema. */
export function jsonSchemaOf(
  schemaLike: { toJSONSchema?: () => JSONSchema } | JSONSchema,
): JSONSchema {
  if (typeof (schemaLike as { toJSONSchema?: () => JSONSchema }).toJSONSchema === 'function') {
    return (schemaLike as { toJSONSchema: () => JSONSchema }).toJSONSchema();
  }
  return schemaLike as JSONSchema;
}
