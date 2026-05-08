import type { Capability } from '@polaris/core';

/**
 * Plugin manifest. The fields here are inspected before `setup()` runs:
 * the host validates capability grants against the global permission policy,
 * and lazy-activation triggers are wired so `setup()` only runs when the
 * plugin's surface area is actually needed.
 *
 * This is the spiritual descendant of VS Code's `package.json` activation
 * events combined with Roo Code's mode-scoped capabilities.
 */
export interface PluginManifest {
  /** Stable plugin id. Tools auto-namespace under this when not already namespaced. */
  readonly name: string;
  /** Semver. Required for marketplace/distribution. */
  readonly version: string;
  /** Short description. Surfaced in plugin lists. */
  readonly description?: string;
  /** Author/owner. Surfaced in approval prompts. */
  readonly author?: string;
  /** Polaris engine semver range this plugin is built for. */
  readonly engines?: { readonly polaris: string };
  /**
   * Capability strings the plugin needs. Each is checked against the active
   * permission policy at load time; a plugin requesting unallowed capabilities
   * loads in inert mode (the host registers nothing) and emits a single
   * surfaced warning. Inspired by Roo Code's mode capabilities + Zed's
   * extension manifests.
   */
  readonly capabilities?: readonly Capability[];
  /**
   * Lazy activation triggers. If absent, the plugin loads eagerly. If present,
   * `setup()` is deferred until any trigger matches.
   */
  readonly activates?: ActivationTriggers;
  /** Optional settings descriptor — JSON Schema 2020-12. */
  readonly settingsSchema?: Record<string, unknown>;
  /** Optional default values for settings. */
  readonly defaultSettings?: unknown;
}

export interface ActivationTriggers {
  /** Activate when a tool name (or glob) is referenced. */
  readonly onTool?: readonly string[];
  /** Activate when a slash command (or glob) is invoked. */
  readonly onCommand?: readonly string[];
  /** Activate when the working tree contains a path matching one of these globs. */
  readonly onPath?: readonly string[];
  /** Always-on. */
  readonly always?: boolean;
}
