/**
 * @polaris/plugin-testkit — testing harness for plugin authors (M2).
 *
 * Public surface (planned):
 *   createMockHost(opts)                  fake PluginHost with assertable spies
 *   runPlugin(plugin, opts)               drive a full lifecycle in-process
 *   captureToolCall(host, name, input)    invoke a registered tool, get the result
 *   stdioFixture(serverScriptPath)        spawn an MCP server and assert
 *                                         protocol-level invariants without
 *                                         depending on the MCP Inspector UI
 *
 * Why this exists: the dominant failure mode for MCP/plugin authors is
 * "ship and pray" — only ~5% of MCP servers ship with tests. Polaris
 * plugins should be testable in seconds, with real subprocess fixtures
 * for stdio-transport servers.
 */
export {};
