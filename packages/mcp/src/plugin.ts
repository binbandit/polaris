import { definePlugin } from '@polaris/plugin-api';
import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import type { McpServerConfig, SpuriousOutput, ServerStatus, ConfigDiagnostic } from './types.ts';
import { parseMcpServers } from './config.ts';
import { createMcpRegistry } from './registry.ts';

/**
 * The MCP bridge plugin. Reads servers from one of:
 *   - the Polaris config (`.polaris/config.json` → `mcpServers`)
 *   - a Claude-Code-compatible `.mcp.json` at the project root
 *   - the `servers` option passed in by code
 *
 * Each configured server's tools are registered as Polaris ToolDefs under
 * `<serverId>.<toolName>` so the model sees them like any other tool.
 *
 * Spurious bytes (non-JSON-RPC stdout/stderr) are surfaced via the engine
 * bus event channel `mcp.stderr` so the user sees them — never swallowed.
 */
export interface McpPluginOptions {
  /** Programmatically-provided servers, merged with on-disk config. */
  readonly servers?: Readonly<Record<string, McpServerConfig>>;
  /** Where to look for `.mcp.json`. Default: project root. */
  readonly mcpJsonPath?: string;
  /** Where to look for the Polaris config that may carry `mcpServers`. */
  readonly polarisConfigPath?: string;
}

declare module '@polaris/core' {
  interface EngineEventMap {
    'mcp.stderr': SpuriousOutput;
    'mcp.status': { readonly server: string; readonly status: ServerStatus };
    'mcp.diagnostic': ConfigDiagnostic;
  }
}

export function createMcpPlugin(options: McpPluginOptions = {}) {
  return definePlugin({
    name: 'polaris.mcp',
    version: '0.0.0',
    description: 'Loads MCP servers from .mcp.json and exposes their tools.',
    capabilities: ['mcp:*', 'process:spawn', 'network:*'],
    activates: { always: true },

    async setup({ host, log }) {
      const merged = mergeConfig(host.project.root, options);
      for (const d of merged.diagnostics) {
        host.bus.emit('mcp.diagnostic', d);
        if (d.severity === 'error') log.error(`[mcp:${d.server}] ${d.message}`, d as never);
        else log.warn(`[mcp:${d.server}] ${d.message}`, d as never);
      }

      const registry = createMcpRegistry({
        polarisVersion: host.polarisVersion,
        onSpurious: (e) => host.bus.emit('mcp.stderr', e),
        onStatusChange: (server, status) => host.bus.emit('mcp.status', { server, status }),
        onDiagnostic: (d) => host.bus.emit('mcp.diagnostic', d),
      });

      for (const [id, cfg] of merged.servers) {
        registry.add(id, cfg);
      }

      // Connect everything in parallel. Each result is independent.
      const results = await registry.connectAll();
      const subs: Array<Disposable> = [];
      for (const r of results) {
        if (r.ok) {
          log.info(`mcp:${r.id} connected (${r.toolCount} tools)`);
        } else {
          log.error(`mcp:${r.id} failed: ${r.error}`);
        }
      }

      // Register the tools that successfully resolved.
      for (const tool of registry.tools()) {
        subs.push(host.tools.register(tool));
      }

      return {
        async [Symbol.asyncDispose]() {
          for (const s of subs) s[Symbol.dispose]();
          await registry.close();
        },
      };
    },
  });
}

interface MergedConfig {
  readonly servers: ReadonlyMap<string, McpServerConfig>;
  readonly diagnostics: readonly ConfigDiagnostic[];
}

function mergeConfig(projectRoot: string, opts: McpPluginOptions): MergedConfig {
  const merged = new Map<string, McpServerConfig>();
  const diagnostics: ConfigDiagnostic[] = [];

  // 1) On-disk .mcp.json (Claude-Code-compatible).
  const mcpJson = opts.mcpJsonPath ?? resolve(projectRoot, '.mcp.json');
  if (existsSync(mcpJson)) {
    const parsed = readJson(mcpJson, 'mcpServers');
    if (parsed.errors) diagnostics.push(...parsed.errors);
    if (parsed.value) {
      const r = parseMcpServers(parsed.value);
      for (const [id, c] of r.servers) merged.set(id, c);
      diagnostics.push(...r.diagnostics);
    }
  }

  // 2) Polaris config — `mcpServers` key.
  const polarisCfg = opts.polarisConfigPath ?? resolve(projectRoot, '.polaris/config.json');
  if (existsSync(polarisCfg)) {
    const parsed = readJson(polarisCfg, 'mcpServers');
    if (parsed.errors) diagnostics.push(...parsed.errors);
    if (parsed.value) {
      const r = parseMcpServers(parsed.value);
      for (const [id, c] of r.servers) merged.set(id, c);
      diagnostics.push(...r.diagnostics);
    }
  }

  // 3) Inline.
  if (opts.servers) {
    const r = parseMcpServers(opts.servers as unknown);
    for (const [id, c] of r.servers) merged.set(id, c);
    diagnostics.push(...r.diagnostics);
  }

  return { servers: merged, diagnostics };
}

interface ReadJsonResult {
  readonly value?: unknown;
  readonly errors?: readonly ConfigDiagnostic[];
}

function readJson(path: string, key: string): ReadJsonResult {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (e) {
    return {
      errors: [
        { server: '<file>', severity: 'error', message: `cannot read ${path}: ${(e as Error).message}` },
      ],
    };
  }
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    return { value: obj[key] };
  } catch (e) {
    return {
      errors: [
        {
          server: '<file>',
          severity: 'error',
          message: `${path} is not valid JSON: ${(e as Error).message}`,
        },
      ],
    };
  }
}
