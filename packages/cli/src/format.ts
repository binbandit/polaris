import type { Usage } from '@polaris/core';

export function formatUsage(u: Usage): string {
  const parts: string[] = [];
  if (u.inputTokens) parts.push(`${num(u.inputTokens)} in`);
  if (u.outputTokens) parts.push(`${num(u.outputTokens)} out`);
  if (u.cacheReadInputTokens) parts.push(`${num(u.cacheReadInputTokens)} cached`);
  if (u.reasoningTokens) parts.push(`${num(u.reasoningTokens)} think`);
  return parts.join(' / ');
}

export function formatCost(microUsd: number): string {
  if (microUsd === 0) return '—';
  const usd = microUsd / 1_000_000;
  if (usd < 0.01) return `<$0.01`;
  return `$${usd.toFixed(usd < 1 ? 3 : 2)}`;
}

function num(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}
