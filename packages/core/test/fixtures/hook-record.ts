#!/usr/bin/env bun
/**
 * Fixture: writes the JSON received on stdin to a file passed via env
 * RECORD_TO, then exits with `{"action":"continue"}`.
 *
 * Used to verify the hook-spawning Module passes the right payload.
 */
export {};
const payload = await Bun.stdin.text();
const target = process.env.RECORD_TO;
if (target) await Bun.write(target, payload);
process.stdout.write(JSON.stringify({ action: 'continue' }));
