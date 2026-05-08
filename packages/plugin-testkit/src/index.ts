/**
 * @polaris/plugin-testkit — the testing harness for Polaris plugins.
 *
 * Plugin authors get a typed Interface for spinning up an in-process host,
 * invoking tools through the runtime, and asserting against bus events —
 * without copy-pasting 60 lines of engine wiring into every test file.
 *
 * Public surface:
 *   makeHarness(plugin, opts?) → Harness
 *   Harness has: cwd, host, bus, invoke, register, cleanup,
 *                listToolEvents, await using disposal
 */
export { makeHarness } from './harness.ts';
export type { Harness, HarnessOptions } from './harness.ts';
