import type { EventBus } from '../events/bus.ts';
import type { EngineEventMap } from '../events/engine-events.ts';
import type { HookEvent, HookHandler, HookPayload, HookResult } from '../types/hooks.ts';

/**
 * Hook registry — handlers indexed by event, dispatched in priority order.
 * Always emits a `hook.fired` engine event when an interception decision is
 * made, so the user/author can see what's happening.
 */
export interface HookRegistry {
  register<E extends HookEvent>(handler: HookHandler<E>): Disposable;
  unregister(id: string): void;
  /**
   * Remove every handler contributed by `owner`. Returns the count.
   * Used by M2's hot reload to yank everything a plugin contributed.
   * Parity with ToolRegistry + ProviderRegistry (both via OwnerRegistry).
   */
  unregisterByOwner(owner: string): number;
  /** Fire-and-forget. Returns merged result honoring the strongest decision. */
  dispatch<E extends HookEvent>(
    event: E,
    payload: HookPayload<E>,
  ): Promise<HookResult<E> | undefined>;
  /** For diagnostics. */
  list(event?: HookEvent): readonly HookHandler[];
}

export function createHookRegistry(bus: EventBus<EngineEventMap>): HookRegistry {
  const byEvent = new Map<HookEvent, HookHandler[]>();

  function sortedFor(e: HookEvent): HookHandler[] {
    return [...(byEvent.get(e) ?? [])].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
  }

  return {
    register(handler) {
      const list = byEvent.get(handler.event) ?? [];
      list.push(handler as HookHandler);
      byEvent.set(handler.event, list);
      return {
        [Symbol.dispose]: () => this.unregister(handler.id),
      };
    },
    unregister(id) {
      for (const [evt, list] of byEvent.entries()) {
        byEvent.set(
          evt,
          list.filter((h) => h.id !== id),
        );
      }
    },
    unregisterByOwner(owner) {
      let removed = 0;
      for (const [evt, list] of byEvent.entries()) {
        const next = list.filter((h) => {
          const keep = h.source !== owner;
          if (!keep) removed++;
          return keep;
        });
        byEvent.set(evt, next);
      }
      return removed;
    },
    async dispatch<E extends HookEvent>(
      event: E,
      payload: HookPayload<E>,
    ): Promise<HookResult<E> | undefined> {
      const handlers = sortedFor(event);
      let last: HookResult<E> | undefined;
      for (const h of handlers) {
        try {
          // biome-ignore lint/suspicious/noExplicitAny: typed at call sites
          const r = (await (h.handler as any)(payload)) as HookResult<E> | undefined;
          if (r && typeof r === 'object' && 'action' in r) {
            bus.emit('hook.fired', {
              hookId: String(h.id),
              event,
              source: h.source,
              action: r.action,
              note: 'note' in r ? (r.note as string | undefined) : undefined,
            });
            // Stop on terminal decisions.
            if (
              r.action === 'deny' ||
              r.action === 'cancel' ||
              r.action === 'substitute' ||
              r.action === 'preempt'
            ) {
              return r;
            }
            last = r;
          }
        } catch (err) {
          bus.emit('error', err as Error);
        }
      }
      return last;
    },
    list(event) {
      if (event) return sortedFor(event);
      return [...byEvent.values()].flat();
    },
  };
}
