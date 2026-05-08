/**
 * Re-export from @polaris/plugin-testkit. Kept as a thin shim so the test
 * files don't need to change their imports; new plugins should import
 * from @polaris/plugin-testkit directly.
 */
export { makeHarness } from '@polaris/plugin-testkit';
export type { Harness } from '@polaris/plugin-testkit';
