# @polaris/plugin-api

Public types and authoring helpers for Polaris plugins. The contract
plugin authors target.

## What it is

Two helpers (`definePlugin`, `defineTool`) plus a curated set of types
re-exported from [`@polaris/core`](../core). Identity wrappers at
runtime; their job is to anchor TypeScript inference and stabilize the
shape that hosts (the SDK, the server, the testkit) load. Plugin
packages depend only on `@polaris/plugin-api` so authoring stays one
small surface.

## When you'd reach for this

- You're writing a plugin — start here. Examples in `plugins-builtin/`
  (`fs`, `search`, `shell`) are written against this exact surface.
- You're writing a tool — `defineTool` carries `inputSchema` and
  optional `outputSchema` (JSON Schema 2020-12). It accepts a Zod
  schema via the `jsonSchemaOf` helper.
- You're reading code that consumes plugins and want the manifest
  shape (`PluginManifest`, `ActivationTriggers`, `Capability`).

## Install / In-tree

For first-party plugins, workspace-internal:
`"@polaris/plugin-api": "workspace:*"`. Once plugins ship via npm,
this package will be the public dependency they declare.

## Quick example

A minimal plugin with one tool:

```ts
import { definePlugin, defineTool } from '@polaris/plugin-api';

export default definePlugin({
  name: 'github',
  version: '1.0.0',
  description: 'GitHub helpers',
  capabilities: ['network:api.github.com', 'env:GITHUB_TOKEN'],
  activates: { onTool: ['github.*'] }, // lazy — `setup` defers until referenced
  async setup({ host, log }) {
    const sub = host.tools.register(
      defineTool({
        name: 'github.list_issues',
        description: 'List open issues for a repo.',
        capabilities: ['network:api.github.com'],
        parallelSafe: true,
        inputSchema: {
          type: 'object',
          properties: { repo: { type: 'string' } },
          required: ['repo'],
          additionalProperties: false,
        },
        async execute(input, ctx) {
          const { repo } = input as { repo: string };
          ctx.log.info('listing', { repo });
          // ... fetch + return JSON ...
          return { issues: [] };
        },
      }),
    );
    return { [Symbol.asyncDispose]: async () => sub[Symbol.dispose]() };
  },
});
```

Pattern with Zod for argument typing:

```ts
import { z } from 'zod';
import { defineTool, jsonSchemaOf } from '@polaris/plugin-api';

const Args = z.object({ path: z.string() });
defineTool({
  name: 'fs.read',
  description: 'Read a file',
  inputSchema: jsonSchemaOf(Args),
  async execute(input) {
    const args = Args.parse(input);
    return await Bun.file(args.path).text();
  },
});
```

## Key APIs

- `definePlugin(def)` — packages/plugin-api/src/define-plugin.ts:26.
  Returns `def` unchanged; exists for type inference and as the future
  hook for compile-time manifest validation.
- `defineTool(def)` — packages/plugin-api/src/define-tool.ts:23.
  Same shape, anchors `ToolDef<I, O>`.
- `jsonSchemaOf(zodOrSchema)` — packages/plugin-api/src/define-tool.ts:28.
  Promote a Zod v4 schema (`.toJSONSchema()`) to JSON Schema, or
  pass-through an existing JSON Schema.
- `PluginDefinition<S>` — packages/plugin-api/src/define-plugin.ts:32.
  The shape of a plugin's default export: manifest fields plus
  `setup({ host, settings, log }) → AsyncDisposable | void`.
- `PluginSetupContext<S>` — packages/plugin-api/src/define-plugin.ts:41.
  What `setup()` receives. The `host` is the engine's plugin-facing
  surface (tools, hooks, providers, bus, log, project, capability
  grants).
- `PluginManifest` — packages/plugin-api/src/manifest.ts:12. Fields
  inspected before `setup()` runs: `name`, `version`, `capabilities`,
  `activates` (`onTool` / `onCommand` / `onPath` / `always`),
  `settingsSchema`, `defaultSettings`.
- Re-exported from `@polaris/core`: `Capability`, `ContentPart`,
  `HookEvent`, `HookHandler`, `JSONSchema`, `Message`, `ModelInfo`,
  `PluginHost`, `Provider`, `ProviderCapabilities`, `StreamRequest`,
  `ToolContext`, `ToolDef`, `ToolEvent`, `ToolResultOutput`.

## Activation

Plugins with no `activates` block load eagerly. A plugin with
`activates` defers `setup()` until any trigger matches:

- `onTool: ['github.*']` — when a tool name (or glob) is referenced
- `onCommand: ['/issues']` — when a slash command is invoked
- `onPath: ['.github/**']` — when the working tree contains a match
- `always: true` — always-on (the default for built-ins)

## Capabilities

Capability strings are checked against the active permission policy at
load time. A plugin requesting unallowed capabilities loads in **inert
mode** (the host registers nothing) and emits a single surfaced
warning. Common shapes:

- `fs:read:**`, `fs:write:**`, `fs:list:**`
- `bash:*`, `process:spawn`
- `network:api.github.com`, `network:*`
- `env:GITHUB_TOKEN`
- `mcp:*`

## See also

- [`@polaris/plugin-testkit`](../plugin-testkit) — write a passing test
  for your plugin in five lines.
- [`@polaris/core`](../core) for the engine's full type vocabulary.
- The `plugins-builtin/` directory for working references.
