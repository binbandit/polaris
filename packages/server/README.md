# @polaris/server

HTTP+SSE daemon hosting a Polaris agent. One server, many surfaces.

## What it is

The second Adapter on top of the same Engine the SDK uses. Wraps an
`Agent` (from `@polaris/sdk`) in a tiny Bun.serve HTTP API with read
endpoints for catalogs / sessions and a Server-Sent Events stream for
running turns. The protocol is JSON-shaped and deliberately compatible
with bearer-token auth (Authorization header), so adding auth is a
small follow-up.

This is what `polaris serve` boots.

## When you'd reach for this

- You want a long-running Polaris daemon an editor extension, web app,
  or non-TS client can talk to over HTTP.
- You're embedding Polaris in a larger service and want it isolated
  behind a process boundary.
- You're building a remote/desktop split (GUI on the laptop, agent on
  a beefy box).

For the in-process equivalent, use `@polaris/sdk`'s `createAgent`
directly — it's the same Engine, no transport overhead.

## In-tree

Workspace-internal. Depend on it via `"@polaris/server": "workspace:*"`.

## Quick example

```ts
import { createAgent, makeElicitFn, denyAllElicitation } from '@polaris/sdk';
import { startPolarisServer } from '@polaris/server';
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '@polaris/provider-anthropic';

const agent = await createAgent({
  provider: createAnthropicProvider(),
  defaultModel: DEFAULT_ANTHROPIC_MODEL,
  // No UI to ask the user, so deny by default. A real wire-protocol
  // approval flow is on the M2 roadmap.
  elicit: makeElicitFn(denyAllElicitation),
});

const server = startPolarisServer({
  agent,
  hostname: 'localhost',
  port: 9876,
  cors: true,
});

console.log(`listening on ${server.url.origin}`);
// Block until SIGINT, then `await server.stop(); await agent[Symbol.asyncDispose]();`
```

Or just run `polaris serve --port 9876` from a project directory.

## Wire protocol (v1)

| Method | Path                            | Returns                                  |
| ------ | ------------------------------- | ---------------------------------------- |
| GET    | `/v1/health`                    | `{ ok: true }`                           |
| GET    | `/v1/providers`                 | `ProviderInfo[]` (with model catalogs)   |
| GET    | `/v1/tools`                     | `ToolDef[]` (sans `execute`)             |
| GET    | `/v1/skills`                    | `Skill[]` (without body)                 |
| GET    | `/v1/skills/:name`              | `Skill` with body                        |
| GET    | `/v1/sessions`                  | `SessionListItem[]`                      |
| POST   | `/v1/sessions`                  | `{ sessionId }`                          |
| GET    | `/v1/sessions/:id`              | `Session`                                |
| GET    | `/v1/sessions/:id/turns`        | `Turn[]`                                 |
| POST   | `/v1/sessions/:id/turns`        | **SSE stream**                           |

The `POST /v1/sessions/:id/turns` body is `{ text, model?, providerId?,
... }` and the response is `Content-Type: text/event-stream` with
events:

| Event    | Data                          |
| -------- | ----------------------------- |
| `stream` | `NormalizedEvent`             |
| `tool`   | `{ phase, ... }`              |
| `usage`  | `Usage`                       |
| `hook`   | hook fired payload            |
| `final`  | `RunResult`                   |
| `error`  | `{ code, message }`           |

CORS is on by default (browser clients work out of the box). Pass
`cors: false` (or `--no-cors` to the CLI) to disable.

## Key APIs

- `startPolarisServer(opts)` — packages/server/src/serve.ts:54.
  Returns a `PolarisServer` (`url`, `port`, `bun`, `stop`,
  `[Symbol.asyncDispose]`). Holds a reference to the agent; doesn't
  own its lifecycle.
- `PolarisServerOptions` — packages/server/src/serve.ts:36:
  `agent`, `hostname`, `port` (default 9876; `0` lets the OS pick),
  `cors` (default `true`).

## Auth

Out of v1 scope — bind to `localhost` by default. The wire protocol is
deliberately compatible with `Authorization: Bearer <token>`, so
adding auth is a small follow-up.

## Tests / development

```bash
cd packages/server
bun test
```

`test/serve.test.ts` boots the server against a scripted in-process
provider and exercises every endpoint, including the SSE stream.

## See also

- [`@polaris/sdk`](../sdk) — what the server wraps.
- [`@polaris/cli`](../cli) — the `polaris serve` command.
- [Root README](../../README.md) for the "one daemon, many surfaces"
  tenet.
