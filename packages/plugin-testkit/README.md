# @polaris/plugin-testkit

Test harness for Polaris plugin authors. Spin up a real engine in a
temp directory, register your plugin, invoke its tools through the
runtime, assert on bus events.

## What it is

`makeHarness(plugin)` builds the same registries / runtime /
permission matcher / plugin host the SDK builds — minus the agent loop
and provider — drops your plugin's `setup()` against it, hands you
back a `Harness` with `cwd`, `host`, `bus`, `invoke`, `getTool`, and
auto-cleanup. No engine wiring boilerplate in every test file.

The harness also defaults the permission policy to allow-all and
elicit to auto-accept, so happy-path tests don't have to reason about
either. Override either when you actually want to test approval flow
or policy interaction.

## When you'd reach for this

- You're testing a plugin's tool: invoke it through the runtime, get
  a real `ToolInvocationOutcome`.
- You want to assert on engine events your plugin emits — subscribe
  to `harness.bus` directly.
- You need a temp project root with seeded files — pass the `files`
  option.

## In-tree

Workspace-internal. Add as a dev dependency:
`"@polaris/plugin-testkit": "workspace:*"`.

## Quick example

```ts
import { test, expect } from 'bun:test';
import { makeHarness } from '@polaris/plugin-testkit';
import myPlugin from '@/index.ts';

test('myPlugin.greet returns hello', async () => {
  await using h = await makeHarness(myPlugin, {
    files: { 'README.md': '# project' },
  });
  const result = await h.invoke('myPlugin.greet', { name: 'world' });
  expect(result.status).toBe('ok');
  if (result.status === 'ok') {
    expect(result.output).toBe('hello world');
  }
});

test('myPlugin asks for approval on destructive ops', async () => {
  let asked = false;
  await using h = await makeHarness(myPlugin, {
    elicit: async () => {
      asked = true;
      return { action: 'deny' };
    },
  });
  const r = await h.invoke('myPlugin.delete', { path: 'x' });
  expect(asked).toBe(true);
  expect(r.status).toBe('denied');
});
```

For a real example see `plugins-builtin/fs/test/read.test.ts`,
`plugins-builtin/search/test/grep.test.ts`, and
`plugins-builtin/shell/test/shell.test.ts` — all built on this harness.

## Key APIs

- `makeHarness(plugin, opts?)` — packages/plugin-testkit/src/harness.ts:66.
  Returns an `AsyncDisposable` `Harness`. `await using` cleans up the
  temp directory.
- `Harness.invoke(name, input)` — runs the tool through the real
  `ToolRuntime` (validation, hooks, policy, error capture) and returns
  a `ToolInvocationOutcome` with `status: 'ok' | 'error' | 'denied' |
  ...`.
- `Harness.getTool(name)` — fetch a registered `ToolDef` without
  invoking it.
- `Harness.host` — the `PluginHost` your plugin's `setup()` was given.
- `Harness.bus` — the engine event bus. Subscribe with
  `bus.on('tool.after', …)` etc.
- `HarnessOptions` — packages/plugin-testkit/src/harness.ts:25:
  - `policy` (defaults to `{ default: 'allow', rules: [] }`)
  - `elicit` (defaults to auto-accept)
  - `files` (relative path → string; pre-populates the temp root)

## Tests / development

```bash
cd packages/plugin-testkit
bun test     # the harness has no tests of its own; the built-in plugins exercise it
```

## See also

- [`@polaris/plugin-api`](../plugin-api) — the surface your plugins
  target.
- [`@polaris/core`](../core) — what the harness wires up under the hood.
- `plugins-builtin/fs/test/`, `plugins-builtin/search/test/`,
  `plugins-builtin/shell/test/` — production-grade examples.
