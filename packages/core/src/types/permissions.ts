import type { Capability } from './tool.ts';

/**
 * Permission policy. Layered: enterprise > user > project > session.
 *
 * Defaults to "ask" — every tool call surfaces unless an explicit allow/deny
 * matches. We deliberately reject the YOLO/auto-approve default; it demos
 * well and gets users owned in production (see Goose Operation Pale Fire,
 * Roo Code's auto-approve terminal CVE class).
 */
export interface PermissionPolicy {
  readonly default: PermissionDefault;
  readonly rules: readonly PermissionRule[];
  /** Skip approval for tools whose execute() is read-only and trivially safe. */
  readonly trustReadOnly?: boolean;
  /** When true, the prompt-injection scanner runs over fetched content. */
  readonly scanInjections?: boolean;
}

export type PermissionDefault = 'ask' | 'deny' | 'allow';

export interface PermissionRule {
  /** Capability glob, e.g. `fs:read:**`, `network:api.github.com`, `bash:*`. */
  readonly capability: Capability;
  /** Tool name glob, e.g. `fs.read`, `github.*`, `*`. */
  readonly tool?: string;
  readonly decision: 'allow' | 'deny' | 'ask';
  /** Optional human note, surfaced in the approval UI. */
  readonly reason?: string;
}

export interface PermissionDecision {
  readonly outcome: 'allow' | 'deny';
  readonly source: 'rule' | 'user' | 'default' | 'ai-router';
  readonly rule?: PermissionRule;
  readonly reason?: string;
}

export interface PermissionRequest {
  readonly tool: string;
  readonly capabilities: readonly Capability[];
  readonly inputPreview: unknown;
  readonly cwd: string;
}
