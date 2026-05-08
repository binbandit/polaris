#!/usr/bin/env bun
export {};
await Bun.stdin.text();
process.stdout.write(JSON.stringify({ action: 'deny', message: 'policy violation' }));
