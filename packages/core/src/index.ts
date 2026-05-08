/**
 * @polaris/core — the engine. Public exports are the contract that
 * @polaris/sdk re-exports to consumers.
 */

export * from './agent/index.ts';
export * from './config/index.ts';
export * from './engine.ts';
export * from './errors.ts';
export * from './events/index.ts';
export * from './glob.ts';
export * from './permissions/index.ts';
export * from './runtime/index.ts';
export * from './session/index.ts';
export * from './skills/index.ts';
export * from './types/index.ts';

export const VERSION = '0.0.0';
