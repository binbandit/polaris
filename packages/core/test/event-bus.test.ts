import { test, expect } from 'bun:test';
import { createEventBus } from '../src/index.ts';

interface Map {
  ping: { count: number };
  pong: string;
  error: Error;
}

test('B1 — on/emit delivers events to listeners', () => {
  const bus = createEventBus<Map>();
  const seen: number[] = [];
  bus.on('ping', (e) => seen.push(e.count));
  bus.emit('ping', { count: 1 });
  bus.emit('ping', { count: 2 });
  expect(seen).toEqual([1, 2]);
});

test('B2 — multiple listeners on same event all receive', () => {
  const bus = createEventBus<Map>();
  const a: number[] = [];
  const b: number[] = [];
  bus.on('ping', (e) => a.push(e.count));
  bus.on('ping', (e) => b.push(e.count));
  bus.emit('ping', { count: 7 });
  expect(a).toEqual([7]);
  expect(b).toEqual([7]);
});

test('B3 — Subscription.dispose stops further deliveries', () => {
  const bus = createEventBus<Map>();
  const seen: number[] = [];
  const sub = bus.on('ping', (e) => seen.push(e.count));
  bus.emit('ping', { count: 1 });
  sub.dispose();
  bus.emit('ping', { count: 2 });
  expect(seen).toEqual([1]);
});

test('B4 — `using` declaration disposes the subscription on scope exit', () => {
  const bus = createEventBus<Map>();
  const seen: number[] = [];
  {
    using sub = bus.on('ping', (e) => seen.push(e.count));
    bus.emit('ping', { count: 1 });
    void sub;
  }
  bus.emit('ping', { count: 2 });
  expect(seen).toEqual([1]);
});

test('B5 — once delivers exactly one event then auto-disposes', () => {
  const bus = createEventBus<Map>();
  const seen: number[] = [];
  bus.once('ping', (e) => seen.push(e.count));
  bus.emit('ping', { count: 1 });
  bus.emit('ping', { count: 2 });
  expect(seen).toEqual([1]);
});

test('B6 — sync listener throw is isolated and re-emitted on `error`', () => {
  const bus = createEventBus<Map>();
  const errs: Error[] = [];
  bus.on('error', (e) => errs.push(e));
  bus.on('ping', () => {
    throw new Error('boom');
  });
  bus.emit('ping', { count: 1 });
  expect(errs.length).toBe(1);
  expect(errs[0]?.message).toBe('boom');
});

test('B7 — async listener rejection is captured + surfaced on `error`', async () => {
  const bus = createEventBus<Map>();
  const errs: Error[] = [];
  bus.on('error', (e) => errs.push(e));
  bus.on('ping', async () => {
    throw new Error('async boom');
  });
  bus.emit('ping', { count: 1 });
  // Yield once so the async listener's rejection lands.
  await Bun.sleep(2);
  expect(errs.length).toBe(1);
  expect(errs[0]?.message).toBe('async boom');
});

test('B8 — emitAwaited waits for async listeners to settle', async () => {
  const bus = createEventBus<Map>();
  let done = false;
  bus.on('ping', async () => {
    await Bun.sleep(20);
    done = true;
  });
  await bus.emitAwaited('ping', { count: 0 });
  expect(done).toBe(true);
});

test('B9 — clear() drops all listeners', () => {
  const bus = createEventBus<Map>();
  const seen: number[] = [];
  bus.on('ping', (e) => seen.push(e.count));
  bus.clear();
  bus.emit('ping', { count: 1 });
  expect(seen).toEqual([]);
});

test('B10 — listeners added during emission are not invoked for the current event', () => {
  // Snapshot semantics — we copy the listener set before iterating, so a
  // listener can safely subscribe a new listener without seeing the in-flight
  // event echo back to itself.
  const bus = createEventBus<Map>();
  const seen: number[] = [];
  bus.on('ping', (e) => {
    seen.push(e.count);
    if (e.count === 1) bus.on('ping', (ee) => seen.push(100 + ee.count));
  });
  bus.emit('ping', { count: 1 });
  bus.emit('ping', { count: 2 });
  // First emit only goes to the original listener (1). Second emit hits
  // both: original (2) and the late-added (102).
  expect(seen).toEqual([1, 2, 102]);
});
