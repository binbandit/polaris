import type { PluginHost } from '@polaris/core';
import type { PluginManifest } from './manifest.ts';

/**
 * The plugin author's primary entry point.
 *
 * @example
 *   export default definePlugin({
 *     name: 'github',
 *     version: '1.0.0',
 *     capabilities: ['network:api.github.com', 'env:GITHUB_TOKEN'],
 *     activates: { onTool: ['github.*'] },
 *     async setup({ host, log }) {
 *       using sub = host.tools.register({
 *         name: 'github.list_issues',
 *         description: 'List open issues',
 *         inputSchema: { type: 'object', properties: { repo: { type: 'string' } }, required: ['repo'] },
 *         async execute({ repo }) {
 *           // ...
 *         },
 *       });
 *       return { [Symbol.asyncDispose]: async () => {} };
 *     },
 *   });
 */
export function definePlugin<S = unknown>(def: PluginDefinition<S>): PluginDefinition<S> {
  // Identity wrapper today; the type narrows author-side, while the host
  // imports the runtime form. Future: validate manifest shape at definition.
  return def;
}

export interface PluginDefinition<S = unknown> extends PluginManifest {
  /**
   * Called when the plugin activates. Return an AsyncDisposable so the host
   * can hot-reload cleanly. Return `void` for plugins that have no resources
   * to release; the host calls registered `Disposable` subscriptions for you.
   */
  setup(ctx: PluginSetupContext<S>): Promise<PluginInstance | void> | PluginInstance | void;
}

export interface PluginSetupContext<S = unknown> {
  readonly host: PluginHost;
  readonly settings: S;
  readonly log: PluginHost['log'];
  /** Bun shell helper, present when capabilities allow. */
  readonly $?: (strings: TemplateStringsArray, ...values: unknown[]) => unknown;
}

export interface PluginInstance extends Partial<AsyncDisposable> {
  readonly [Symbol.asyncDispose]?: () => Promise<void>;
}

/** Convenience type for the default-export shape host loaders look for. */
export type PolarisPluginModule<S = unknown> = {
  default: PluginDefinition<S>;
};
