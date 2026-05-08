#!/usr/bin/env bun
/**
 * Test fixture: a hook script that reads the event payload as JSON on stdin
 * and prints `{"action":"continue"}` to stdout. Always succeeds.
 *
 * Used by config-hooks.test.ts.
 */
const _payload = await Bun.stdin.text();
process.stdout.write(JSON.stringify({ action: 'continue' }));
