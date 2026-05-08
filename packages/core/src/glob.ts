/**
 * Glob Matcher Module — one Implementation behind a small Interface, used
 * everywhere Polaris needs to ask "does this string match this pattern?"
 *
 * Today it backs:
 *   - the Permission Matcher (capability strings like `fs:read:**`)
 *   - the Search plugin's .gitignore parser
 *   - (M2) the Skill activation `paths` predicate
 *
 * Different surfaces want different separators and slightly different
 * semantics, so the Interface takes options instead of branching internally.
 *
 *   `*`  matches one path segment (no separators)
 *   `**` matches anything including separators
 *
 * Other features (negation, character classes, brace expansion, etc.)
 * are deliberately out of scope until a behavior demands them.
 */

export interface GlobOptions {
  /**
   * Characters treated as path separators. `*` will not cross any of them;
   * `**` will. Default: `'/'`.
   *
   * Capability matchers pass `':/'` so neither `:` nor `/` is crossed by `*`.
   */
  readonly separators?: string;
}

export type GlobMatcher = (input: string) => boolean;

/**
 * Compile a glob pattern into a Matcher. The Matcher is anchored on both
 * ends — i.e. it tests the entire input string, not a prefix.
 */
export function compileGlob(pattern: string, opts: GlobOptions = {}): GlobMatcher {
  const re = patternToRegExp(pattern, opts.separators ?? '/');
  return (input) => re.test(input);
}

/** Convenience: one-shot check without retaining the compiled Matcher. */
export function globMatch(pattern: string, input: string, opts: GlobOptions = {}): boolean {
  return compileGlob(pattern, opts)(input);
}

function patternToRegExp(pattern: string, separators: string): RegExp {
  const seps = escapeForCharClass(separators);
  const segChar = `[^${seps}]`;
  // Two-pass so the `**` substitution doesn't get re-matched by `*`.
  const GLOBSTAR = 'GLOBSTAR';
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, GLOBSTAR)
    .replace(/\*/g, `${segChar}*`)
    .split(GLOBSTAR)
    .join('.*');
  return new RegExp(`^${escaped}$`);
}

function escapeForCharClass(chars: string): string {
  return chars.replace(/[\]\\^-]/g, '\\$&');
}
