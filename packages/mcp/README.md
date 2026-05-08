# @polaris/mcp

MCP client + bridge plugin with the stdio sanitizing proxy.

## What it is

The host that fixes the failure modes every other MCP harness leaves on
the table:

- **Stray stdout doesn't corrupt the JSON-RPC stream.** The
  `SanitizingStdioTransport` filters non-JSON-RPC bytes out of the data
  channel and surfaces them on a separate `mcp.stderr` event so users
  see them instead of getting an opaque parse error (claude-code's
  -32000 class of bug).
- **One bad server entry doesn't kill the rest.** Per-entry config
  validation produces a `ConfigDiagnostic` per failure; the rest still
  boot (claude-code #39039).
- **A misbehaving server is paused with a visible reason** instead of
  silently retry-looping (the circuit breaker emits `mcp.status`).

The package ships both the low-level pieces (transport, connect,
registry, config parser) and a ready-made bridge plugin
(`createMcpPlugin`) that the CLI / SDK already use.

## When you'd reach for this

- You're using the SDK or CLI and want MCP servers reachable from your
  agent → just include `createMcpPlugin()` in your `plugins` list (the
  CLI already does).
- You're building a non-Polaris MCP client and want a sanitizing
  stdio transport — `SanitizingStdioTransport` is reusable.
- You want to validate a `.mcp.json` payload programmatically:
  `parseMcpServers`.
- You want raw connection control without the plugin glue:
  `connectMcpServer` / `createMcpRegistry`.

## In-tree

Workspace-internal. Depend on it via `"@polaris/mcp": "workspace:*"`.

## Quick example

The most common shape — drop the bridge plugin into your agent and
servers from `.mcp.json` and `.polaris/config.json` light up:

```ts
import { createAgent } from '@polaris/sdk';
import { createMcpPlugin } from '@polaris/mcp';
import { createAnthropicProvider } from '@polaris/provider-anthropic';

await using agent = await createAgent({
  provider: createAnthropicProvider(),
  plugins: [
    createMcpPlugin({
      // Optional — usually you'd let the SDK forward the parsed
      // .polaris/config.json#mcpServers section here.
      servers: {
        github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] },
      },
    }),
  ],
});

// Surfaced when an MCP server prints to stdout/stderr without JSON-RPC framing.
using sub = agent.bus.on('mcp.stderr', (e) => {
  console.warn(`[mcp:${e.server}/${e.stream}] ${e.bytes}`);
});
```

For a non-plugin use of just the transport:

```ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SanitizingStdioTransport } from '@polaris/mcp';

const transport = new SanitizingStdioTransport({
  command: 'mcp-server-foo',
  args: [],
  onSpurious: (e) => console.warn(e),
});
const client = new Client({ name: 'my-app', version: '1.0.0' }, { capabilities: {} });
await client.connect(transport);
```

## Key APIs

- `createMcpPlugin(options?)` — packages/mcp/src/plugin.ts:49. The
  authoritative bridge. Reads `.mcp.json` at the project root (Claude
  Code-compatible) and merges with the inline `servers` option (the
  SDK passes the parsed `.polaris/config.json#mcpServers` slice). Each
  configured server's tools are namespaced as `<serverId>.<toolName>`.
- `SanitizingStdioTransport` — packages/mcp/src/sanitizing-stdio-transport.ts.
  The transport itself. Implements `Transport` from
  `@modelcontextprotocol/sdk` and surfaces stray bytes via `onSpurious`.
- `connectMcpServer(opts)` — packages/mcp/src/client.ts:28. One
  connection to one server; returns an `McpConnection`.
- `createMcpRegistry(opts)` — packages/mcp/src/registry.ts. Holds many
  connections, parallelizes connect, exposes `tools()` for the
  registered ToolDefs, manages the circuit breaker and `mcp.status`
  events.
- `parseMcpServers(value)` — packages/mcp/src/config.ts. Validates a
  raw `mcpServers` object; returns `{ servers, diagnostics }` so a bad
  entry produces a diagnostic, not an exception.
- Types: `McpServerConfig` (`StdioServerConfig | HttpServerConfig |
  SseServerConfig`), `ServerStatus`, `SpuriousOutput`,
  `ConfigDiagnostic` — packages/mcp/src/types.ts.

The plugin emits three engine bus events (declared via interface
merging on `EngineEventMap`): `mcp.stderr`, `mcp.status`,
`mcp.diagnostic`.

## Tests / development

```bash
cd packages/mcp
bun test
```

Tests cover the sanitizing transport (fixtures spawn small mock servers
in `test/fixtures/`), config parser, and registry behaviors (connect,
fail, circuit-break).

## See also

- The MCP spec: <https://modelcontextprotocol.io/>
- [`@polaris/sdk`](../sdk) — what most callers use this through.
- [`@polaris/cli`](../cli) — the `polaris run` and `polaris serve`
  paths both load `createMcpPlugin()`.
