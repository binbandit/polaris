#!/usr/bin/env bun
const _payload = await Bun.stdin.text();
process.stdout.write(JSON.stringify({ action: 'deny', message: 'policy violation' }));
