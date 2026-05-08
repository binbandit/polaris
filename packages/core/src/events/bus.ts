/**
 * Tiny typed event bus. Synchronous dispatch, async handlers fire-and-forget
 * unless awaited via `emitAwaited`. The whole system runs on this — TUI
 * subscribes for paint, session store subscribes for persistence, hooks
 * subscribe for interception, etc.
 *
 * Designed so you can hold a `using` subscription that auto-disposes:
 *
 *   using sub = bus.on('text-delta', e => paint(e.text));
 */

/**
 * Listener return type is `void` — that triggers TypeScript's "void special
 * rule": any function regardless of its actual return type is assignable to
 * a `() => void` slot. Means tests can write `bus.on('x', e => seen.push(e))`
 * without TS complaining about the `number` from Array.prototype.push.
 *
 * Async listeners returning Promise still work — the runtime detects them
 * via duck-typing in `emit()` and routes rejections through the error
 * channel.
 */
export type Listener<T> = (event: T) => void;

export interface Subscription extends Disposable {
  /** Imperative dispose — equivalent to `[Symbol.dispose]()`. */
  dispose(): void;
}

export interface EventBus<EventMap extends Record<keyof EventMap, unknown>> {
  on<K extends keyof EventMap>(type: K, listener: Listener<EventMap[K]>): Subscription;
  once<K extends keyof EventMap>(type: K, listener: Listener<EventMap[K]>): Subscription;
  off<K extends keyof EventMap>(type: K, listener: Listener<EventMap[K]>): void;
  emit<K extends keyof EventMap>(type: K, event: EventMap[K]): void;
  emitAwaited<K extends keyof EventMap>(type: K, event: EventMap[K]): Promise<void>;
  /** Drain everything; for shutdown. */
  clear(): void;
}

export function createEventBus<
  EventMap extends Record<keyof EventMap, unknown>,
>(): EventBus<EventMap> {
  const listeners = new Map<keyof EventMap, Set<Listener<unknown>>>();

  function getSet(type: keyof EventMap): Set<Listener<unknown>> {
    let set = listeners.get(type);
    if (!set) {
      set = new Set();
      listeners.set(type, set);
    }
    return set;
  }

  function makeSub<K extends keyof EventMap>(
    type: K,
    listener: Listener<EventMap[K]>,
  ): Subscription {
    let disposed = false;
    return {
      dispose() {
        if (disposed) return;
        disposed = true;
        listeners.get(type)?.delete(listener as Listener<unknown>);
      },
      [Symbol.dispose]() {
        this.dispose();
      },
    };
  }

  return {
    on(type, listener) {
      getSet(type).add(listener as Listener<unknown>);
      return makeSub(type, listener);
    },
    once(type, listener) {
      const wrapped: Listener<EventMap[typeof type]> = (e) => {
        sub.dispose();
        return listener(e);
      };
      const sub = this.on(type, wrapped);
      return sub;
    },
    off(type, listener) {
      listeners.get(type)?.delete(listener as Listener<unknown>);
    },
    emit(type, event) {
      const set = listeners.get(type);
      if (!set) return;
      for (const l of [...set]) {
        try {
          // Listener return is typed `void` (special rule). At runtime
          // it might be anything — including a Promise we should observe.
          const r = (l as Listener<EventMap[typeof type]>)(event) as unknown;
          if (r && typeof (r as Promise<void>).catch === 'function') {
            (r as Promise<void>).catch((err) => {
              // Async listener errors must not poison the emitter.
              // Re-emit as a synthetic 'error' event if the bus has one.
              if (listeners.has('error' as keyof EventMap)) {
                this.emit('error' as keyof EventMap, err as EventMap[keyof EventMap]);
              } else {
                console.error('[polaris/bus] unhandled async listener error', err);
              }
            });
          }
        } catch (err) {
          if (listeners.has('error' as keyof EventMap)) {
            this.emit('error' as keyof EventMap, err as EventMap[keyof EventMap]);
          } else {
            console.error('[polaris/bus] unhandled listener error', err);
          }
        }
      }
    },
    async emitAwaited(type, event) {
      const set = listeners.get(type);
      if (!set) return;
      for (const l of [...set]) {
        await (l as Listener<EventMap[typeof type]>)(event);
      }
    },
    clear() {
      listeners.clear();
    },
  };
}
