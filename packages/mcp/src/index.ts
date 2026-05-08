/**
 * @polaris/mcp — MCP client + bridge with the stdio sanitizing proxy.
 *
 * The host that fixes the #1 MCP failure mode (stray stdout corrupting the
 * stream — 38% of failures, error code -32000), per-entry config validation
 * (one bad server doesn't kill the rest — claude-code #39039), and a
 * surfaced circuit breaker so a misbehaving server is paused with a visible
 * diagnostic instead of going into a silent retry loop.
 */
export { SanitizingStdioTransport } from './sanitizing-stdio-transport.ts';
export type { SanitizingStdioOptions } from './sanitizing-stdio-transport.ts';
export { connectMcpServer } from './client.ts';
export type { McpConnection, McpConnectOptions } from './client.ts';
export { createMcpRegistry } from './registry.ts';
export type { McpRegistry, RegistryOptions, ConnectResult } from './registry.ts';
export { parseMcpServers } from './config.ts';
export type { ParsedMcpConfig } from './config.ts';
export { createMcpPlugin } from './plugin.ts';
export type { McpPluginOptions } from './plugin.ts';
export type {
  McpServerConfig,
  StdioServerConfig,
  HttpServerConfig,
  SseServerConfig,
  ServerStatus,
  SpuriousOutput,
  ConfigDiagnostic,
} from './types.ts';
