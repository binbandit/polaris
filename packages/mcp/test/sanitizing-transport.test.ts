import { test, expect } from 'bun:test';
import { SanitizingStdioTransport } from '../src/sanitizing-stdio-transport.ts';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import type { SpuriousOutput } from '../src/types.ts';
import { resolve } from 'node:path';

const FIXTURE = resolve(import.meta.dir, 'fixtures/echo-server.ts');

test('sanitizing transport separates JSON-RPC from spurious bytes', async () => {
  const spurious: SpuriousOutput[] = [];
  const messages: JSONRPCMessage[] = [];

  const transport = new SanitizingStdioTransport({
    serverId: 'fixture',
    command: 'bun',
    args: ['run', FIXTURE],
    onSpurious: (e) => spurious.push(e),
  });

  transport.onmessage = (m) => messages.push(m);

  await transport.start();

  // Send an `initialize` request, then `tools/list`, and assert both got
  // proper JSON-RPC responses.
  await transport.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  await transport.send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });

  // Wait for both responses.
  const deadline = Date.now() + 5000;
  while (messages.length < 2 && Date.now() < deadline) {
    await Bun.sleep(20);
  }
  await transport.close();

  expect(messages.length).toBeGreaterThanOrEqual(2);
  const initRes = messages.find((m) => 'id' in m && m.id === 1) as
    | { result?: { protocolVersion: string } }
    | undefined;
  expect(initRes?.result?.protocolVersion).toBe('2025-11-25');

  // We expect at least the cosmetic banner and the JSON-but-not-JSON-RPC line.
  const stdoutSpurious = spurious.filter((s) => s.stream === 'stdout');
  expect(stdoutSpurious.length).toBeGreaterThanOrEqual(2);
  expect(stdoutSpurious.some((s) => s.bytes.includes('hello banner'))).toBe(true);

  // stderr line should also have come through.
  const stderrSpurious = spurious.filter((s) => s.stream === 'stderr');
  expect(stderrSpurious.some((s) => s.bytes.includes('[fixture] starting up'))).toBe(true);
});
