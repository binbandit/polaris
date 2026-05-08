import type { Agent, Skill } from '@polaris/sdk';
import { PolarisError, SessionId } from '@polaris/sdk';

type BunServer = ReturnType<typeof Bun.serve>;

/**
 * Polaris HTTP+SSE daemon. One Adapter on top of the Engine that the SDK
 * also sits on. Same Module graph, different surface.
 *
 * Wire protocol (v1, JSON over HTTP, SSE for streams):
 *
 *   GET    /v1/health                          → { ok: true }
 *   GET    /v1/providers                       → ProviderInfo[]
 *   GET    /v1/tools                           → ToolDef[] (sans `execute`)
 *   GET    /v1/skills                          → Skill[] (without body)
 *   GET    /v1/skills/:name                    → Skill (with body)
 *
 *   GET    /v1/sessions                        → SessionListItem[]
 *   POST   /v1/sessions                        → { sessionId }
 *   GET    /v1/sessions/:id                    → Session
 *   GET    /v1/sessions/:id/turns              → Turn[]
 *
 *   POST   /v1/sessions/:id/turns              { text, model?, providerId?, ... }
 *      streams Server-Sent Events as the turn runs:
 *        event: stream    data: NormalizedEvent
 *        event: tool      data: { phase, ... }
 *        event: usage     data: Usage
 *        event: hook      data: { ... }
 *        event: final     data: RunResult
 *        event: error     data: { code, message }
 *
 * Auth: out of v1 scope. Bind to localhost by default; the spec is
 * deliberately compatible with bearer tokens (Authorization header) so
 * remote-served Polaris is a small follow-up.
 */
export interface PolarisServerOptions {
  readonly agent: Agent;
  /** Hostname to bind. Default 'localhost'. Pass '0.0.0.0' for all interfaces. */
  readonly hostname?: string;
  /** Port. Default 9876. Pass 0 to let the OS choose. */
  readonly port?: number;
  /** Enable CORS for browser clients. Default true. */
  readonly cors?: boolean;
}

export interface PolarisServer extends AsyncDisposable {
  readonly url: URL;
  readonly port: number;
  /** Underlying Bun server, exposed for advanced use. */
  readonly bun: BunServer;
  stop(): Promise<void>;
}

export function startPolarisServer(opts: PolarisServerOptions): PolarisServer {
  const { agent } = opts;

  const bun = Bun.serve({
    hostname: opts.hostname ?? 'localhost',
    port: opts.port ?? 9876,
    async fetch(req) {
      try {
        const url = new URL(req.url);
        const route = `${req.method} ${url.pathname}`;
        const corsHeaders = (opts.cors ?? true) ? CORS_HEADERS : {};

        if (req.method === 'OPTIONS') {
          return new Response(null, { status: 204, headers: corsHeaders });
        }

        // Health.
        if (route === 'GET /v1/health') return json({ ok: true }, 200, corsHeaders);

        // Catalogs (read-only).
        if (route === 'GET /v1/providers') {
          const providers = agent.providers.list();
          const out = await Promise.all(
            providers.map(async (p) => ({
              id: p.id,
              capabilities: p.capabilities,
              models: await p.models(),
            })),
          );
          return json(out, 200, corsHeaders);
        }
        if (route === 'GET /v1/tools') {
          const tools = agent.tools.list().map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            inputSchema: t.inputSchema,
            outputSchema: t.outputSchema,
            capabilities: t.capabilities,
            parallelSafe: t.parallelSafe,
            streamPartial: t.streamPartial,
          }));
          return json(tools, 200, corsHeaders);
        }
        if (route === 'GET /v1/skills') {
          const skills = agent.skills.list().map((s: Skill) => ({
            name: s.name,
            description: s.description,
            whenToUse: s.whenToUse,
            allowedTools: s.allowedTools,
            paths: s.paths,
            always: s.always,
            source: s.source,
          }));
          return json(skills, 200, corsHeaders);
        }
        const skillShow = url.pathname.match(/^\/v1\/skills\/([^/]+)$/);
        if (req.method === 'GET' && skillShow) {
          const skill = agent.skills.get(decodeURIComponent(skillShow[1] ?? ''));
          if (!skill) return json({ error: 'not found' }, 404, corsHeaders);
          return json(skill, 200, corsHeaders);
        }

        // Sessions: list, create, fetch, list turns.
        if (route === 'GET /v1/sessions') {
          return json(agent.sessions.listSessions(), 200, corsHeaders);
        }
        if (route === 'POST /v1/sessions') {
          const session = agent.sessions.createSession({ cwd: process.cwd() });
          return json({ sessionId: session.id }, 201, corsHeaders);
        }
        const sessionShow = url.pathname.match(/^\/v1\/sessions\/([^/]+)$/);
        if (req.method === 'GET' && sessionShow) {
          const id = SessionId(decodeURIComponent(sessionShow[1] ?? ''));
          const session = agent.sessions.getSession(id);
          if (!session) return json({ error: 'not found' }, 404, corsHeaders);
          return json(session, 200, corsHeaders);
        }
        const turnsList = url.pathname.match(/^\/v1\/sessions\/([^/]+)\/turns$/);
        if (req.method === 'GET' && turnsList) {
          const id = SessionId(decodeURIComponent(turnsList[1] ?? ''));
          return json(agent.sessions.listTurns(id), 200, corsHeaders);
        }

        // Run a turn (SSE stream).
        if (req.method === 'POST' && turnsList) {
          const id = SessionId(decodeURIComponent(turnsList[1] ?? ''));
          const body = (await req.json()) as TurnRequestBody;
          if (!body.text || typeof body.text !== 'string') {
            return json({ error: '`text` is required' }, 400, corsHeaders);
          }
          return streamTurn(agent, id, body, corsHeaders);
        }

        return json({ error: `no route for ${route}` }, 404, corsHeaders);
      } catch (e) {
        const err = e as Error;
        return json(
          {
            error: 'internal',
            message: err.message,
            code: e instanceof PolarisError ? e.code : 'UNKNOWN',
          },
          500,
        );
      }
    },
  });

  const stop = async () => {
    bun.stop(true);
  };

  return {
    url: new URL(`http://${bun.hostname}:${bun.port}`),
    port: bun.port ?? 0,
    bun,
    stop,
    async [Symbol.asyncDispose]() {
      await stop();
    },
  };
}

interface TurnRequestBody {
  readonly text: string;
  readonly model?: string;
  readonly providerId?: string;
  readonly maxToolTurns?: number;
  readonly system?: { text: string };
}

function streamTurn(
  agent: Agent,
  sessionId: ReturnType<typeof SessionId>,
  body: TurnRequestBody,
  cors: Record<string, string>,
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      function send(event: string, data: unknown) {
        const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
        controller.enqueue(encoder.encode(line));
      }

      // Subscribe to bus channels for the duration of this turn.
      using sub1 = agent.bus.on('stream.event', (e) => send('stream', e.event));
      using sub2 = agent.bus.on('tool.before', (e) =>
        send('tool', { phase: 'before', ...e }),
      );
      using sub3 = agent.bus.on('tool.after', (e) =>
        send('tool', { phase: 'after', ...e }),
      );
      using sub4 = agent.bus.on('tool.error', (e) =>
        send('tool', {
          phase: 'error',
          ...e,
          error: { code: e.error.code, message: e.error.message },
        }),
      );
      using sub5 = agent.bus.on('usage.tick', (e) => send('usage', e));
      using sub6 = agent.bus.on('hook.fired', (e) => send('hook', e));
      void sub1;
      void sub2;
      void sub3;
      void sub4;
      void sub5;
      void sub6;

      try {
        const result = await agent.run({
          text: body.text,
          sessionId,
          ...(body.model ? { model: body.model } : {}),
          ...(body.providerId ? { providerId: body.providerId } : {}),
          ...(body.maxToolTurns !== undefined ? { maxToolTurns: body.maxToolTurns } : {}),
          ...(body.system ? { system: body.system } : {}),
        });
        send('final', result);
      } catch (e) {
        const err = e as Error;
        send('error', {
          code: e instanceof PolarisError ? e.code : 'UNKNOWN',
          message: err.message,
        });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      ...cors,
    },
  });
}

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
};

function json(value: unknown, status = 200, cors: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(value, null, 2), {
    status,
    headers: { 'content-type': 'application/json', ...cors },
  });
}
