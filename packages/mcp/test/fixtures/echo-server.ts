#!/usr/bin/env bun
/**
 * Fixture: a minimal MCP-shaped echo server. Intentionally noisy on stdout
 * with non-JSON-RPC bytes so we can verify the sanitizing transport
 * separates them from real frames.
 *
 * Real spec messages: every line is a single JSON object with `jsonrpc:"2.0"`.
 * We:
 *   1. Print a cosmetic banner (stdout) that should be flagged as spurious.
 *   2. Print a non-JSON random log line (stdout) that should be flagged.
 *   3. Read JSON-RPC requests from stdin and respond.
 *   4. Print one stderr line so the stderr pump path is exercised.
 *
 * Used by mcp.test.ts.
 */
export {};

console.log('hello banner — not JSON-RPC, should be flagged'); // spurious stdout
console.log('{"this":"is json but not jsonrpc"}'); // spurious because no jsonrpc field
process.stderr.write('[fixture] starting up\n');

const reader = Bun.stdin.stream().getReader();
const decoder = new TextDecoder();
let buf = '';

const handlers: Record<string, (params: unknown) => unknown> = {
  initialize: () => ({
    protocolVersion: '2025-11-25',
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: 'echo-fixture', version: '0.0.0' },
  }),
  'tools/list': () => ({
    tools: [
      {
        name: 'echo',
        description: 'Echo back the input string',
        inputSchema: {
          type: 'object',
          properties: { message: { type: 'string' } },
          required: ['message'],
        },
      },
    ],
  }),
  'tools/call': (params) => {
    const { name, arguments: args } = params as { name: string; arguments: { message?: string } };
    if (name === 'echo') {
      return { content: [{ type: 'text', text: `echo: ${args.message ?? ''}` }] };
    }
    return { content: [{ type: 'text', text: 'unknown tool' }], isError: true };
  },
};

while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  buf += decoder.decode(value, { stream: true });
  let nl = buf.indexOf('\n');
  while (nl !== -1) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (line.trim()) {
      try {
        const msg = JSON.parse(line) as { id?: number | string; method?: string; params?: unknown };
        if (msg.method && msg.id !== undefined) {
          const handler = handlers[msg.method];
          if (handler) {
            process.stdout.write(
              `${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: handler(msg.params) })}\n`,
            );
          } else {
            process.stdout.write(
              `${JSON.stringify({
                jsonrpc: '2.0',
                id: msg.id,
                error: { code: -32601, message: `method not found: ${msg.method}` },
              })}\n`,
            );
          }
        }
      } catch {
        // ignore malformed input
      }
    }
    nl = buf.indexOf('\n');
  }
}
