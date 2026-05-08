import { test, expect } from 'bun:test';
import { ToolCallId, TurnId, ZERO_USAGE } from '@polaris/sdk';
import {
  formatCost,
  formatUsage,
  renderPermissionPrompt,
  renderStatusLine,
  renderTextPart,
  renderToolPart,
  renderTurnHeader,
  renderTurnSummary,
} from '@/presenter.ts';

const tcid = (s: string) => ToolCallId(s);

test('P1 — formatCost renders cents-precise dollar amounts', () => {
  // microUsd is millionths of a cent. 1234567 = $1.234567.
  expect(formatCost(0)).toBe('$0.0000');
  expect(formatCost(1750)).toBe('$0.0018'); // $0.00175 → 4 decimal display
  expect(formatCost(1_234_567)).toBe('$1.2346');
  expect(formatCost(99_999_999)).toBe('$100.00'); // big numbers compact to 2 decimals
});

test('P2 — formatUsage renders tokens with locale separators and aligned suffixes', () => {
  expect(formatUsage({ ...ZERO_USAGE, inputTokens: 1250, outputTokens: 340, totalTokens: 1590 }))
    .toBe('1,250 in  ·  340 out');
  // No tokens at all → empty string. The caller decides whether to render
  // a placeholder; the presenter doesn't second-guess.
  expect(formatUsage(ZERO_USAGE)).toBe('');
  // Cache reads / reasoning tokens, when present, get appended.
  expect(
    formatUsage({
      ...ZERO_USAGE,
      inputTokens: 5000,
      outputTokens: 800,
      cacheReadInputTokens: 4500,
      reasoningTokens: 120,
      totalTokens: 5800,
    }),
  ).toBe('5,000 in  ·  800 out  ·  4,500 cached  ·  120 reasoning');
});

test('P3 — renderTurnHeader uses chevron for user, plain label for assistant', () => {
  expect(renderTurnHeader('user')).toBe('you  >  ');
  expect(renderTurnHeader('assistant')).toBe('assistant');
});

test('P4 — renderToolPart shows the canonical → name preview status form', () => {
  // Pending: no result yet, surface the input preview.
  expect(
    renderToolPart({
      type: 'tool',
      toolCallId: tcid('t1'),
      name: 'fs.read',
      input: { path: 'src/cli/run.ts' },
      isError: false,
      status: 'pending',
    }),
  ).toBe('  →  fs.read  src/cli/run.ts');

  // Running: same as pending visually but with a hint.
  expect(
    renderToolPart({
      type: 'tool',
      toolCallId: tcid('t2'),
      name: 'fs.write',
      input: { path: 'a.ts', content: 'long…' },
      isError: false,
      status: 'running',
    }),
  ).toBe('  →  fs.write  a.ts  …');

  // Done: dim "ok" suffix instead of …
  expect(
    renderToolPart({
      type: 'tool',
      toolCallId: tcid('t3'),
      name: 'fs.read',
      input: { path: 'a.ts' },
      output: 'file contents',
      isError: false,
      status: 'done',
    }),
  ).toBe('  →  fs.read  a.ts  ok');

  // Error: explicit FAILED marker for clarity.
  expect(
    renderToolPart({
      type: 'tool',
      toolCallId: tcid('t4'),
      name: 'shell.run',
      input: { cmd: 'rm -rf /' },
      isError: true,
      status: 'error',
    }),
  ).toBe('  →  shell.run  rm -rf /  FAILED');
});

test('P5 — renderTextPart indents two spaces and wraps at width', () => {
  const text = 'Sure — I will add a `--max-tokens` flag to packages/cli/src/commands/run.ts.';
  const lines = renderTextPart(text, { width: 40 });
  // Every line indented by 2 spaces.
  for (const l of lines) {
    expect(l.startsWith('  ')).toBe(true);
    // Lines should not exceed the configured width (including indent).
    expect(l.length).toBeLessThanOrEqual(40);
  }
  // Reassembly recovers the original text (modulo the wrap-spaces).
  const recovered = lines.map((l) => l.slice(2)).join(' ');
  expect(recovered).toBe(text);
});

test('P5b — renderTextPart preserves explicit newlines as paragraph breaks', () => {
  const lines = renderTextPart('first paragraph\n\nsecond paragraph', { width: 80 });
  // A blank line (two-space indent only) appears between paragraphs.
  expect(lines).toEqual(['  first paragraph', '  ', '  second paragraph']);
});

test('P5c — renderTextPart preserves long unbreakable tokens (URLs, paths)', () => {
  const url = 'https://example.com/some/very/long/path/that/cannot/be/broken/easily';
  const lines = renderTextPart(`See ${url} for more.`, { width: 30 });
  // The URL stays on its own line if it doesn't fit anywhere else.
  expect(lines.some((l) => l.includes(url))).toBe(true);
});

test('P6 — renderTurnSummary shows stop reason · usage · cost', () => {
  const line = renderTurnSummary({
    id: TurnId('t-1'),
    status: 'done',
    parts: [],
    usage: { ...ZERO_USAGE, inputTokens: 1250, outputTokens: 340, totalTokens: 1590 },
  }, { costMicroUsd: 12_400 });
  expect(line).toBe('  end-turn  ·  1,250 in  ·  340 out  ·  $0.0124');
});

test('P6b — renderTurnSummary appends context % when contextWindow given', () => {
  const line = renderTurnSummary(
    {
      id: TurnId('t-2'),
      status: 'done',
      parts: [],
      usage: { ...ZERO_USAGE, inputTokens: 6_000, outputTokens: 500, totalTokens: 6_500 },
    },
    { costMicroUsd: 7_000, contextWindow: 200_000 },
  );
  expect(line.endsWith('  ·  3% ctx')).toBe(true);
});

test('P6c — renderTurnSummary surfaces "ERROR" prominently when status=error', () => {
  const line = renderTurnSummary({
    id: TurnId('t-3'),
    status: 'error',
    parts: [],
    usage: ZERO_USAGE,
  }, { costMicroUsd: 0 });
  expect(line).toContain('ERROR');
});

test('P7 — renderStatusLine without budget shows hints only', () => {
  const line = renderStatusLine({ costMicroUsd: 0 });
  expect(line).toContain('Esc cancels');
  expect(line).toContain('? help');
  expect(line).not.toContain('budget');
});

test('P7b — renderStatusLine with budget shows "$x / $y budget" first', () => {
  const line = renderStatusLine({ costMicroUsd: 12_400, budgetMicroUsd: 1_000_000 });
  expect(line.startsWith('  $0.0124  /  $1.0000  budget')).toBe(true);
  expect(line).toContain('Esc cancels');
});

test('P8 — renderPermissionPrompt shows tool, capabilities, input preview, and choices', () => {
  const lines = renderPermissionPrompt({
    tool: 'fs.write',
    capabilities: ['fs:write:./src/**'],
    inputPreview: { path: 'src/cli/run.ts' },
  });
  // The tool name appears at column 0 with an attention-grabber.
  expect(lines.some((l) => l.includes('fs.write'))).toBe(true);
  // Capabilities surfaced verbatim — users need to see what they're granting.
  expect(lines.some((l) => l.includes('fs:write:./src/**'))).toBe(true);
  // The input preview is rendered.
  expect(lines.some((l) => l.includes('src/cli/run.ts'))).toBe(true);
  // Choices listed.
  const all = lines.join('\n');
  expect(all).toContain('y');
  expect(all).toContain('n');
});
