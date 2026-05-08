import type { PermissionPrompt, TurnPartView, TurnView, Usage } from '@polaris/sdk';

type ToolPart = Extract<TurnPartView, { type: 'tool' }>;

export interface TurnSummaryOptions {
  readonly costMicroUsd: number;
  readonly contextWindow?: number;
  readonly stopReason?: string;
}

/**
 * Pure presenter functions for the calm line-oriented Polaris TUI.
 *
 * Everything in this file is a pure function from data to text. No I/O,
 * no ANSI escape state, no terminal width detection — those concerns live
 * in the renderer that consumes these primitives. Keeping the presenter
 * pure is what makes the TUI testable: the unit tests here pin the visual
 * contract; the renderer is a thin shell that streams these strings out.
 */

/**
 * Format a microUsd amount as a dollar string. Below $10 → 4 decimals
 * (so sub-cent costs are visible during a turn). At/above $10 → 2 decimals
 * (so the column doesn't drift). The threshold matches what most terminal
 * tools use for cost displays.
 */
export function formatCost(microUsd: number): string {
  const usd = microUsd / 1_000_000;
  return usd >= 10 ? `$${usd.toFixed(2)}` : `$${usd.toFixed(4)}`;
}

const SEP = '  ·  ';
const N = (n: number): string => n.toLocaleString('en-US');

/**
 * Render usage as a single line. Empty string if there are no tokens
 * recorded yet — caller decides whether to print a placeholder.
 *
 * Order matches the order users care about: input first, output second,
 * cache-read and reasoning trailing because they're informational rather
 * than billable in the dominant sense.
 */
export function formatUsage(usage: Usage): string {
  const parts: string[] = [];
  if (usage.inputTokens > 0) parts.push(`${N(usage.inputTokens)} in`);
  if (usage.outputTokens > 0) parts.push(`${N(usage.outputTokens)} out`);
  if (usage.cacheReadInputTokens > 0) parts.push(`${N(usage.cacheReadInputTokens)} cached`);
  if (usage.reasoningTokens > 0) parts.push(`${N(usage.reasoningTokens)} reasoning`);
  return parts.join(SEP);
}

/**
 * Header line that introduces a turn. The user gets a chevron prompt with
 * trailing space (so the renderer can print user input on the same line);
 * the assistant gets a plain label (assistant body is indented underneath).
 */
export function renderTurnHeader(role: 'user' | 'assistant'): string {
  return role === 'user' ? 'you  >  ' : 'assistant';
}

/**
 * One-line summary of a tool invocation. The shape is `→ name  preview  status`
 * where status is:
 *   pending | running → "…"  (waiting)
 *   done             → "ok"  (success)
 *   error            → "FAILED"  (load-bearing word; users scan for it)
 *
 * The preview is a single short string derived from the tool's input — `path`
 * for fs tools, `cmd` for shell, the truncated input JSON otherwise. We don't
 * know the tool's input shape at presenter level; we sniff a few common field
 * names that are conventional in the Polaris built-ins.
 */
export function renderToolPart(p: ToolPart): string {
  const preview = previewToolInput(p.input);
  let suffix: string;
  switch (p.status) {
    case 'pending':
      suffix = preview ? '' : '…';
      break;
    case 'running':
      suffix = '  …';
      break;
    case 'done':
      suffix = '  ok';
      break;
    case 'error':
      suffix = '  FAILED';
      break;
  }
  const head = `  →  ${p.name}`;
  return preview ? `${head}  ${preview}${suffix}` : `${head}${suffix || ''}`;
}

/**
 * One-line summary printed after a turn completes. Shape is
 * `  <stop>  ·  <usage>  ·  <cost>  [·  <ctx>% ctx]`. Status 'error' bolts
 * an "ERROR" prefix on so the reader sees it immediately on scan.
 */
export function renderTurnSummary(turn: TurnView, opts: TurnSummaryOptions): string {
  const usage = turn.usage ?? { ...EMPTY_USAGE };
  const stop = opts.stopReason ?? (turn.status === 'error' ? 'error' : 'end-turn');
  const parts: string[] = [];
  parts.push(stop);
  const usageStr = formatUsage(usage);
  if (usageStr) parts.push(usageStr);
  parts.push(formatCost(opts.costMicroUsd));
  if (opts.contextWindow && opts.contextWindow > 0) {
    const used = usage.inputTokens + usage.cacheReadInputTokens + usage.outputTokens;
    const pct = Math.round((used / opts.contextWindow) * 100);
    parts.push(`${pct}% ctx`);
  }
  const head = turn.status === 'error' ? '  ERROR  ·  ' : '  ';
  return `${head}${parts.join('  ·  ')}`;
}

/**
 * Bottom-of-screen status hint. When a budget is configured, leads with
 * a `$spent / $budget budget` segment so the user always knows how much
 * has been burned. Followed by key hints separated by a vertical bar.
 */
export function renderStatusLine(opts: {
  readonly costMicroUsd: number;
  readonly budgetMicroUsd?: number;
}): string {
  const segments: string[] = [];
  if (opts.budgetMicroUsd && opts.budgetMicroUsd > 0) {
    const spent = formatCost(opts.costMicroUsd);
    const budget = formatCost(opts.budgetMicroUsd);
    segments.push(`${spent}  /  ${budget}  budget`);
  }
  segments.push('Esc cancels');
  segments.push('? help');
  return `  ${segments.join('  ┃  ')}`;
}

/**
 * Multi-line approval UI for a tool that's gated on permission. Renders:
 *
 *   APPROVE  ·  fs.write
 *   capability:  fs:write:./src/**
 *   input:       {"path":"src/cli/run.ts"}
 *
 *   y) yes, allow once    a) yes, allow this session    n) deny
 *
 * The "APPROVE" attention word is intentional: users skim for it.
 */
export function renderPermissionPrompt(prompt: PermissionPrompt): string[] {
  const lines: string[] = [];
  lines.push(`APPROVE  ·  ${prompt.tool}`);
  for (const cap of prompt.capabilities) {
    lines.push(`  capability:  ${cap}`);
  }
  const preview =
    typeof prompt.inputPreview === 'string'
      ? prompt.inputPreview
      : safeStringify(prompt.inputPreview, 200);
  lines.push(`  input:       ${preview}`);
  lines.push('');
  lines.push('  y) yes, allow once    a) yes, allow this session    n) deny');
  return lines;
}

function safeStringify(v: unknown, max: number): string {
  try {
    const j = JSON.stringify(v);
    return j.length <= max ? j : `${j.slice(0, max - 1)}…`;
  } catch {
    return String(v);
  }
}

const EMPTY_USAGE: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheWriteInputTokens: 0,
  reasoningTokens: 0,
  totalTokens: 0,
};

/**
 * Render a paragraph of text as indented, width-wrapped lines.
 *
 * Indent is always 2 spaces (matches the calm visual hierarchy: header at
 * column 0, body at column 2, tool entries at column 2 too).
 *
 * Wrapping is greedy on whitespace, with a fallback for unbreakable tokens
 * (URLs, paths) that exceed the width — those go on their own line, even
 * if that line overflows. Mid-token breaking would corrupt URLs in copy-paste.
 *
 * Explicit newlines in the input are preserved as paragraph breaks (a blank
 * indented line between adjacent paragraphs).
 */
export function renderTextPart(
  text: string,
  opts: { readonly width: number; readonly indent?: number },
): string[] {
  const indent = ' '.repeat(opts.indent ?? 2);
  const usable = Math.max(1, opts.width - indent.length);
  const out: string[] = [];

  const paragraphs = text.split('\n');
  for (let p = 0; p < paragraphs.length; p++) {
    const para = paragraphs[p]!;
    if (para === '') {
      out.push(indent);
      continue;
    }
    const words = para.split(/\s+/);
    let line = '';
    for (const w of words) {
      if (!w) continue;
      if (line === '') {
        // First word on this line — accept it even if it overflows.
        line = w;
      } else if (line.length + 1 + w.length <= usable) {
        line = `${line} ${w}`;
      } else {
        out.push(indent + line);
        line = w;
      }
    }
    if (line !== '') out.push(indent + line);
  }

  return out;
}

function previewToolInput(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const obj = input as Record<string, unknown>;
  // Common conventional fields, in priority order. The Polaris built-ins
  // standardize on these names so the preview is consistent across tools.
  for (const k of ['path', 'cmd', 'pattern', 'query', 'url']) {
    const v = obj[k];
    if (typeof v === 'string' && v.length > 0) return v;
  }
  // Fallback: short JSON. Cap at ~60 chars to keep lines tight.
  try {
    const j = JSON.stringify(obj);
    if (j.length <= 60) return j;
    return `${j.slice(0, 57)}…`;
  } catch {
    return '';
  }
}
