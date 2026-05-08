import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { ToolDef, JSONSchema } from '@polaris/core';
import { ToolError } from '@polaris/core';
import { SanitizingStdioTransport } from './sanitizing-stdio-transport.ts';
import type { McpServerConfig, SpuriousOutput } from './types.ts';

/**
 * One connection to one MCP server. Wraps the SDK Client with our transport
 * choice and exposes a clean async API. Tool definitions returned by the
 * server are translated into Polaris ToolDefs that the registry registers.
 */
export interface McpConnection extends AsyncDisposable {
  readonly serverId: string;
  readonly tools: () => Promise<readonly ToolDef[]>;
  readonly close: () => Promise<void>;
}

export interface McpConnectOptions {
  readonly serverId: string;
  readonly config: McpServerConfig;
  readonly polarisVersion: string;
  readonly onSpurious?: (e: SpuriousOutput) => void;
}

export async function connectMcpServer(opts: McpConnectOptions): Promise<McpConnection> {
  const transport = buildTransport(opts);
  const client = new Client(
    { name: 'polaris', version: opts.polarisVersion },
    { capabilities: { roots: { listChanged: true } } },
  );

  await client.connect(transport);

  return {
    serverId: opts.serverId,
    async tools() {
      const r = await client.listTools();
      return r.tools.map((t) =>
        translateMcpTool(t, opts.serverId, async (input: unknown) => {
          const res = await client.callTool({
            name: t.name,
            arguments: input as Record<string, unknown>,
          });
          // The SDK returns a Result with `content` array (text/image/audio/resource)
          // and `isError`. We forward the content as-is to the model and propagate
          // isError so the agent loop can mark the tool result accordingly.
          if (res.isError) {
            throw new ToolError('MCP_TOOL_ERROR', summarize(res.content), { tool: t.name });
          }
          return res.content;
        }),
      );
    },
    async close() {
      await client.close();
    },
    async [Symbol.asyncDispose]() {
      await client.close();
    },
  };
}

function buildTransport(opts: McpConnectOptions): Transport {
  const c = opts.config;
  const type = c.type ?? 'stdio';
  switch (type) {
    case 'stdio': {
      const stdio = c as Extract<McpServerConfig, { type?: 'stdio' }>;
      return new SanitizingStdioTransport({
        serverId: opts.serverId,
        command: stdio.command,
        args: stdio.args,
        env: stdio.env,
        cwd: stdio.cwd,
        onSpurious: opts.onSpurious,
      });
    }
    case 'http': {
      const http = c as Extract<McpServerConfig, { type: 'http' }>;
      return new StreamableHTTPClientTransport(new URL(http.url), {
        requestInit: { headers: http.headers as HeadersInit | undefined },
      });
    }
    case 'sse': {
      const sse = c as Extract<McpServerConfig, { type: 'sse' }>;
      return new SSEClientTransport(new URL(sse.url), {
        requestInit: { headers: sse.headers as HeadersInit | undefined },
      });
    }
    default:
      throw new Error(`Unknown MCP transport type: ${type}`);
  }
}

interface McpToolDef {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

function translateMcpTool(
  t: McpToolDef,
  serverId: string,
  invoke: (input: unknown) => Promise<unknown>,
): ToolDef {
  // Namespace tools by server id so two servers can't collide on a name.
  const namespacedName = `${sanitizeNs(serverId)}.${t.name}`;
  const outputSchema = t.outputSchema as JSONSchema | undefined;
  const def: ToolDef = {
    name: namespacedName,
    title: t.title ?? t.name,
    description: t.description ?? `(MCP tool from ${serverId})`,
    inputSchema: (t.inputSchema ?? { type: 'object' }) as JSONSchema,
    capabilities: [`mcp:${serverId}`],
    parallelSafe: false,
    needsApproval: true,
    ...(outputSchema ? { outputSchema } : {}),
    async execute(input) {
      return await invoke(input);
    },
  };
  return def;
}

function sanitizeNs(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function summarize(content: unknown): string {
  if (!Array.isArray(content)) return 'MCP tool error';
  const parts: string[] = [];
  for (const c of content) {
    if (c && typeof c === 'object' && 'type' in c) {
      const o = c as { type: string; text?: string };
      if (o.type === 'text' && typeof o.text === 'string') parts.push(o.text);
    }
  }
  return parts.join('\n') || 'MCP tool error';
}
