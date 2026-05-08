#!/usr/bin/env bun
export {};
await Bun.stdin.text();
process.stdout.write(
  JSON.stringify({ action: 'rewrite-input', input: { sanitized: true }, note: 'normalized' }),
);
