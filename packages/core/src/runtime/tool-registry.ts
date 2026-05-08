import type { ToolDef } from '../types/tool.ts';
import { ValidationError } from '../errors.ts';
import { createOwnerRegistry, type OwnerRegistry } from './owner-registry.ts';

/**
 * Registry of tool definitions, keyed by name. Plugins register through this.
 * The agent loop reads from this to build the tool list it sends to the
 * provider. Per-plugin tool ownership is tracked so we can yank everything
 * a plugin contributed when it unloads (or hot-reloads).
 *
 * Implementation is a thin specialization of OwnerRegistry — name extraction
 * + the tool-name validation regex.
 */
export type ToolRegistry = OwnerRegistry<ToolDef>;

const NAME_RE = /^[a-zA-Z0-9_.-]+$/;

export function createToolRegistry(): ToolRegistry {
  return createOwnerRegistry<ToolDef>({
    label: 'tool',
    keyOf: (t) => t.name,
    validate: (name) => {
      if (!NAME_RE.test(name)) {
        throw new ValidationError(
          `Tool name '${name}' is invalid; must match ${NAME_RE.source}`,
          { input: name },
        );
      }
    },
  });
}
