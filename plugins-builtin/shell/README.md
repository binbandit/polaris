# @polaris/plugin-shell

`bash.run` — run shell commands in the project root via `Bun.spawn`.

## What it is

A single tool with conservative defaults, because every harness's
history of YOLO-mode shell tells the same story (Goose Operation Pale
Fire, Roo's auto-approve terminal CVE class, Crush 16-hour CPU melt).
So:

- `needsApproval = true` by default — no auto-approve.
- `cwd` locked to the project root; absolute paths and `..` are
  rejected.
- Timeout enforced (default 60 s, max 30 min).
- Output is streamed via tool progress events; trailing slice with an
  explicit truncation marker (`…[truncated at N bytes]`) so the model
  never silently loses context.
- Common interactive commands (`vim`, `less`, `psql`, plain `node`,
  plain `python`, `ssh`, …) are rejected with a hint to use the
  non-interactive form.

The `bash:*` capability is deliberate — users can write narrow
permission rules in their policy (`bash:npm test`, `bash:git status`)
rather than blanket trust.

## When you'd reach for this

- Almost every agent — pass it in `plugins:` to `createAgent`.
- A reference for safe subprocess handling in Bun (concurrent stream
  tail with a memory clamp, abort signal racing the timeout, SIGTERM
  on abort).

## In-tree

Workspace-internal. Depend on it via
`"@polaris/plugin-shell": "workspace:*"`.

## Quick example

```ts
import { createAgent, makeElicitFn } from '@polaris/sdk';
import shellPlugin from '@polaris/plugin-shell';
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '@polaris/provider-anthropic';

await using agent = await createAgent({
  provider: createAnthropicProvider(),
  defaultModel: DEFAULT_ANTHROPIC_MODEL,
  plugins: [shellPlugin],
  // bash.run requires approval — wire your UI's elicitation transport here.
  elicit: makeElicitFn(/* your transport */),
});

await agent.run({ text: 'Run the tests in packages/core and report any failures.' });
```

## Tool input

```ts
{
  command: string;            // e.g. "bun test"
  cwd?: string;               // project-relative; defaults to root
  timeoutMs?: number;         // 1000…1_800_000; default 60_000
}
```

Result:

```ts
{
  exitCode: number;
  stdout: string;             // possibly trailing-truncated at 64 KB
  stderr: string;             // possibly trailing-truncated at 16 KB
  timedOut: boolean;
}
```

## Key APIs

- `default export` — the `PluginDefinition` (plugins-builtin/shell/src/index.ts:22).
- Activation: `{ always: true }` — eager. Capabilities requested:
  `bash:*`, `process:spawn`.

## Tests / development

```bash
cd plugins-builtin/shell
bun test
```

`test/shell.test.ts` covers exit codes, stdout/stderr capture, timeout
behavior, sandbox cwd rejection, and the interactive-command guard.

## See also

- [`@polaris/plugin-api`](../../packages/plugin-api) and
  [`@polaris/plugin-testkit`](../../packages/plugin-testkit).
- Sibling plugins: [`fs`](../fs), [`search`](../search).
- [Root README](../../README.md) — design tenet #6 (sandboxed by
  default).
