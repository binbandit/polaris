#!/usr/bin/env bun
const _payload = await Bun.stdin.text();
process.stdout.write(
  JSON.stringify({ action: 'rewrite-input', input: { sanitized: true }, note: 'normalized' }),
);
