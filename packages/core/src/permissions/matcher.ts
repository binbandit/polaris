import type {
  PermissionDecision,
  PermissionPolicy,
  PermissionRequest,
  PermissionRule,
} from '../types/permissions.ts';
import type { Capability } from '../types/tool.ts';
import { compileGlob, type GlobMatcher } from '../glob.ts';

/**
 * Match a permission request against a layered policy. First-match-wins,
 * with explicit deny rules always trumping allow rules at the same layer.
 *
 * Capability strings use `:` and `/` as separators — neither is crossed by
 * `*`, but both are crossed by `**`. So `fs:read:**` matches
 * `fs:read:src/index.ts`, while `fs:read:*` only matches `fs:read:foo.ts`.
 */
const CAPABILITY_SEPARATORS = ':/';

export interface Matcher {
  decide(req: PermissionRequest): PermissionDecision;
  /** Returns the rules that would have matched, in evaluation order. */
  explain(req: PermissionRequest): readonly PermissionRule[];
}

export function createMatcher(policy: PermissionPolicy): Matcher {
  // Pre-compile globs once. The Glob Matcher Module is the single source of
  // truth for what `**` and `*` mean here.
  const compiled = policy.rules.map((rule) => ({
    rule,
    capMatch: compileGlob(rule.capability, { separators: CAPABILITY_SEPARATORS }),
    toolMatch: rule.tool
      ? compileGlob(rule.tool, { separators: CAPABILITY_SEPARATORS })
      : null,
  }));

  function matches(rule: { capMatch: GlobMatcher; toolMatch: GlobMatcher | null }, req: PermissionRequest): boolean {
    if (rule.toolMatch && !rule.toolMatch(req.tool)) return false;
    return req.capabilities.some((c) => rule.capMatch(c));
  }

  return {
    decide(req) {
      // Two-pass: deny rules win across the whole policy, then allow rules,
      // then default. This prevents an upstream "allow" from masking a
      // downstream "deny" when policies are merged across layers.
      const denied = compiled.find((r) => r.rule.decision === 'deny' && matches(r, req));
      if (denied) {
        return {
          outcome: 'deny',
          source: 'rule',
          rule: denied.rule,
          reason: denied.rule.reason ?? 'denied by policy',
        };
      }
      const allowed = compiled.find((r) => r.rule.decision === 'allow' && matches(r, req));
      if (allowed) {
        return {
          outcome: 'allow',
          source: 'rule',
          rule: allowed.rule,
          reason: allowed.rule.reason,
        };
      }
      const askExplicit = compiled.find((r) => r.rule.decision === 'ask' && matches(r, req));
      if (askExplicit) {
        // Caller will surface the elicitation. We mark deny here as a stub
        // so callers know they need to ask.
        return { outcome: 'deny', source: 'rule', rule: askExplicit.rule, reason: 'must-ask' };
      }
      return {
        outcome: policy.default === 'allow' ? 'allow' : 'deny',
        source: 'default',
        reason: policy.default === 'ask' ? 'must-ask' : `default ${policy.default}`,
      };
    },
    explain(req) {
      return compiled.filter((r) => matches(r, req)).map((r) => r.rule);
    },
  };
}

export function isCapabilityMatch(pattern: Capability, capability: Capability): boolean {
  return compileGlob(pattern, { separators: CAPABILITY_SEPARATORS })(capability);
}
