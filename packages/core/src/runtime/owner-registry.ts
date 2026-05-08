/**
 * Owner-Scoped Registry — the deep Module behind ToolRegistry, HookRegistry,
 * and ProviderRegistry. Each is a key→value map plus an owner→keys index so
 * a plugin's contributions can be yanked atomically (the foundation of M2's
 * hot reload).
 *
 * Three nearly-identical Implementations had grown up around three separate
 * value types. They all needed:
 *   - register/unregister with owner tracking
 *   - unregisterByOwner returning the count removed
 *   - get/list/snapshot
 *   - last-writer-wins on duplicate keys with a surfaced warning
 *   - Disposable subscriptions
 *
 * This Module owns all of that. The three call sites become one-line
 * specializations whose only job is "tell me how to extract the key from
 * a value of this type."
 */

export interface OwnerRegistry<V> {
  /** Register a value owned by `owner`. The Disposable unregisters it. */
  register(value: V, owner: string): Disposable;
  /** Remove the value with the given key. */
  unregister(key: string): void;
  /** Remove every value contributed by `owner`. Returns the count. */
  unregisterByOwner(owner: string): number;
  /** Look up by key. */
  get(key: string): V | undefined;
  /** All currently-registered values, in insertion order. */
  list(): readonly V[];
  /** Filtered view. */
  snapshot(filter?: (v: V) => boolean): readonly V[];
}

export interface OwnerRegistryOptions<V> {
  /** Extract the registry key from a value. e.g. `(t) => t.name`. */
  readonly keyOf: (value: V) => string;
  /**
   * Optional validation invoked at register time. Throw to refuse a value;
   * tool name regex enforcement uses this hook.
   */
  readonly validate?: (key: string, value: V) => void;
  /**
   * What happens when a duplicate key is registered. Default 'warn-replace'
   * (last-writer-wins with a console warning, matching the previous
   * ToolRegistry behavior). Other modes can be added later if a behavior
   * demands them.
   */
  readonly onConflict?: 'warn-replace' | 'replace-silently';
  /** Label used in conflict-warning messages. */
  readonly label?: string;
}

export function createOwnerRegistry<V>(opts: OwnerRegistryOptions<V>): OwnerRegistry<V> {
  const entries = new Map<string, { value: V; owner: string }>();
  const onConflict = opts.onConflict ?? 'warn-replace';
  const label = opts.label ?? 'entry';

  function self(): OwnerRegistry<V> {
    return registry;
  }

  const registry: OwnerRegistry<V> = {
    register(value, owner) {
      const key = opts.keyOf(value);
      opts.validate?.(key, value);
      if (entries.has(key) && onConflict === 'warn-replace') {
        console.warn(`[polaris/registry] ${label} '${key}' is being overridden by ${owner}`);
      }
      entries.set(key, { value, owner });
      return {
        [Symbol.dispose]: () => self().unregister(key),
      };
    },
    unregister(key) {
      entries.delete(key);
    },
    unregisterByOwner(owner) {
      let n = 0;
      for (const [key, e] of entries.entries()) {
        if (e.owner === owner) {
          entries.delete(key);
          n++;
        }
      }
      return n;
    },
    get(key) {
      return entries.get(key)?.value;
    },
    list() {
      return [...entries.values()].map((e) => e.value);
    },
    snapshot(filter) {
      const all = [...entries.values()].map((e) => e.value);
      return filter ? all.filter(filter) : all;
    },
  };

  return registry;
}
