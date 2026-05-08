import { ValidationError } from '../errors.ts';
import type { ToolDef } from '../types/tool.ts';

/**
 * Registry of tool definitions, keyed by name. Plugins register through this.
 * The agent loop reads from this to build the tool list it sends to the
 * provider. Per-plugin tool ownership is tracked so we can yank everything
 * a plugin contributed when it unloads (or hot-reloads).
 */
export interface ToolRegistry {
  register(tool: ToolDef, owner: string): Disposable;
  unregister(name: string): void;
  unregisterByOwner(owner: string): number;
  get(name: string): ToolDef | undefined;
  list(): readonly ToolDef[];
  /** Snapshot of currently active tools, optionally filtered by name glob. */
  snapshot(filter?: (t: ToolDef) => boolean): readonly ToolDef[];
}

const NAME_RE = /^[a-zA-Z0-9_.-]+$/;

export function createToolRegistry(): ToolRegistry {
  const tools = new Map<string, { def: ToolDef; owner: string }>();

  return {
    register(tool, owner) {
      if (!NAME_RE.test(tool.name)) {
        throw new ValidationError(
          `Tool name '${tool.name}' is invalid; must match ${NAME_RE.source}`,
          { input: tool.name },
        );
      }
      if (tools.has(tool.name)) {
        // Last-writer-wins, but emit warning. Plugins should namespace.
        console.warn(`[polaris/tools] tool '${tool.name}' is being overridden by ${owner}`);
      }
      tools.set(tool.name, { def: tool, owner });
      return {
        [Symbol.dispose]: () => this.unregister(tool.name),
      };
    },
    unregister(name) {
      tools.delete(name);
    },
    unregisterByOwner(owner) {
      let n = 0;
      for (const [name, entry] of tools.entries()) {
        if (entry.owner === owner) {
          tools.delete(name);
          n++;
        }
      }
      return n;
    },
    get(name) {
      return tools.get(name)?.def;
    },
    list() {
      return [...tools.values()].map((e) => e.def);
    },
    snapshot(filter) {
      const all = [...tools.values()].map((e) => e.def);
      return filter ? all.filter(filter) : all;
    },
  };
}
