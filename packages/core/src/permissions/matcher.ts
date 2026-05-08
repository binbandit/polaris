import type {
  PermissionDecision,
  PermissionPolicy,
  PermissionRequest,
  PermissionRule,
} from '../types/permissions.ts';
import type { Capability } from '../types/tool.ts';

/**
 * Match a permission request against a layered policy. First-match-wins,
 * with explicit deny rules always trumping allow rules at the same layer.
 *
 * Matching is glob-based: `fs:read:**` matches `fs:read:src/index.ts`,
 * `github.*` matches `github.list_issues`, `*` matches anything.
 */
export interface Matcher {
  decide(req: PermissionRequest): PermissionDecision;
  /** Returns the rules that would have matched, in evaluation order. */
  explain(req: PermissionRequest): readonly PermissionRule[];
}

export function createMatcher(policy: PermissionPolicy): Matcher {
  // Pre-compile globs once.
  const compiled = policy.rules.map((rule) => ({
    rule,
    capRe: globToRegExp(rule.capability),
    toolRe: rule.tool ? globToRegExp(rule.tool) : null,
  }));

  function matches(rule: (typeof compiled)[number], req: PermissionRequest): boolean {
    if (rule.toolRe && !rule.toolRe.test(req.tool)) return false;
    return req.capabilities.some((c) => rule.capRe.test(c));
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

/**
 * Tiny glob: `*` matches a path segment, `**` matches anything including
 * separators. Path separators are `:` and `/`. Anchors at both ends.
 */
function globToRegExp(glob: string): RegExp {
  // Tokenize — `**` first, then `*`, escape rest.
  let i = 0;
  let out = '^';
  while (i < glob.length) {
    const c = glob[i] ?? '';
    if (c === '*' && glob[i + 1] === '*') {
      out += '.*';
      i += 2;
    } else if (c === '*') {
      out += '[^:/]*';
      i += 1;
    } else if (/[a-zA-Z0-9_:/.-]/.test(c)) {
      out += c;
      i += 1;
    } else {
      out += `\\${c}`;
      i += 1;
    }
  }
  out += '$';
  return new RegExp(out);
}

export function isCapabilityMatch(pattern: Capability, capability: Capability): boolean {
  return globToRegExp(pattern).test(capability);
}
