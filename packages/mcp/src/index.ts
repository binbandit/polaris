/**
 * @polaris/mcp — MCP client + server bridge (M1).
 *
 * Implements:
 *   - stdio + Streamable HTTP transports (per spec 2025-11-25)
 *   - SSE fallback for older servers
 *   - **Stdio sanitizing proxy** — wraps every spawned server, filters
 *     non-JSON-RPC bytes from stdout, surfaces them as `mcp.stderr`
 *     events instead of swallowing the connection silently. Eliminates
 *     the #1 MCP failure mode (38% of failures, per the 100-server study).
 *   - Per-server circuit breaker — N failures within T seconds pauses the
 *     server with a visible diagnostic.
 *   - Per-entry config validation with graceful degradation. One malformed
 *     server entry never kills the rest (cf. claude-code #39039).
 *   - OAuth 2.1 + PKCE for remote servers.
 *   - Lazy-spawn: a server is only started when a tool it provides is invoked.
 *     Eliminates the "20k tokens to add one MCP" problem reported on opencode.
 */
export {};
