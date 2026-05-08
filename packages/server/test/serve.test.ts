import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  createAgent,
  ZERO_USAGE,
  type NormalizedEvent,
  type Provider,
  type ProviderCapabilities,
  type StreamRequest,
} from '@polaris/sdk';
import { startPolarisServer } from '@/serve.ts';

const CAPS: ProviderCapabilities = {
  toolUse: true,
  parallelTools: true,
  partialToolStreaming: false,
  reasoning: { kind: 'none' },
  caching: 'none',
  computerUse: false,
  visionInput: false,
  audioInput: false,
  schemaDialect: 'json-schema-2020-12',
};

function scripted(scripts: ReadonlyArray<readonly NormalizedEvent[]>): Provider {
  let i = 0;
  return {
    id: 'scripted',
    capabilities: CAPS,
    async models() {
      return [
        {
          id: 'm',
          displayName: 'm',
          contextWindow: 1000,
          maxOutputTokens: 100,
          pricing: { inputPerMTok: 0, outputPerMTok: 0, cacheReadPerMTok: 0, cacheWritePerMTok: 0 },
          capabilities: {},
        },
      ];
    },
    async *stream(_req: StreamRequest): AsyncIterable<NormalizedEvent> {
      const s = scripts[i++] ?? [];
      for (const ev of s) yield ev;
    },
  };
}

function tmpRoot(): { cwd: string; cleanup: () => void } {
  const cwd = mkdtempSync(`${tmpdir()}/polaris-server-`);
  return { cwd, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

test('SR1 — /v1/health returns ok', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    await using agent = await createAgent({
      provider: scripted([]),
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 's.sqlite'),
      loadSkillsFromDisk: false,
    });
    await using srv = startPolarisServer({ agent, port: 0 });
    const r = await fetch(`${srv.url.origin}/v1/health`);
    expect(r.status).toBe(200);
    const body = (await r.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
  } finally {
    cleanup();
  }
});

test('SR2 — /v1/providers lists registered providers + their models', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    await using agent = await createAgent({
      provider: scripted([]),
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 's.sqlite'),
      loadSkillsFromDisk: false,
    });
    await using srv = startPolarisServer({ agent, port: 0 });
    const r = await fetch(`${srv.url.origin}/v1/providers`);
    const body = (await r.json()) as Array<{ id: string; models: Array<{ id: string }> }>;
    expect(body[0]?.id).toBe('scripted');
    expect(body[0]?.models[0]?.id).toBe('m');
  } finally {
    cleanup();
  }
});

test('SR3 — POST /v1/sessions creates a session, GET /v1/sessions/:id returns it', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    await using agent = await createAgent({
      provider: scripted([]),
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 's.sqlite'),
      loadSkillsFromDisk: false,
    });
    await using srv = startPolarisServer({ agent, port: 0 });

    const created = await fetch(`${srv.url.origin}/v1/sessions`, { method: 'POST' });
    expect(created.status).toBe(201);
    const { sessionId } = (await created.json()) as { sessionId: string };
    expect(sessionId).toBeDefined();

    const fetched = await fetch(`${srv.url.origin}/v1/sessions/${sessionId}`);
    expect(fetched.status).toBe(200);
    const sess = (await fetched.json()) as { id: string };
    expect(sess.id).toBe(sessionId);
  } finally {
    cleanup();
  }
});

test('SR4 — POST /v1/sessions/:id/turns streams SSE with stream + final events', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    await using agent = await createAgent({
      provider: scripted([
        [
          { type: 'text-delta', text: 'hello ' },
          { type: 'text-delta', text: 'world' },
          { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' },
        ],
      ]),
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 's.sqlite'),
      loadSkillsFromDisk: false,
    });
    await using srv = startPolarisServer({ agent, port: 0 });

    const created = await fetch(`${srv.url.origin}/v1/sessions`, { method: 'POST' });
    const { sessionId } = (await created.json()) as { sessionId: string };

    const turn = await fetch(`${srv.url.origin}/v1/sessions/${sessionId}/turns`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hi' }),
    });
    expect(turn.status).toBe(200);
    expect(turn.headers.get('content-type')).toContain('text/event-stream');

    // Drain the SSE stream and parse events.
    const body = await turn.text();
    expect(body).toContain('event: stream');
    expect(body).toContain('event: final');
    // Final event carries the assistant text.
    const finalLine = body.split('\n').find((l) => {
      try {
        const m = body.match(/event: final\s*\ndata: (.+)/);
        if (!m) return false;
        return l.includes(m[1] ?? '__nope__');
      } catch {
        return false;
      }
    });
    void finalLine;
    expect(body).toContain('hello world');
  } finally {
    cleanup();
  }
});

test('SR5 — /v1/skills lists loaded skills', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    await using agent = await createAgent({
      provider: scripted([]),
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 's.sqlite'),
      loadSkillsFromDisk: false,
      skills: [
        {
          name: 'demo',
          description: 'demo skill',
          body: 'do the demo',
          source: 'inline',
        },
      ],
    });
    await using srv = startPolarisServer({ agent, port: 0 });
    const r = await fetch(`${srv.url.origin}/v1/skills`);
    const body = (await r.json()) as Array<{ name: string; description: string }>;
    expect(body.length).toBe(1);
    expect(body[0]?.name).toBe('demo');

    // Detail endpoint returns the body too.
    const detail = await fetch(`${srv.url.origin}/v1/skills/demo`);
    const skill = (await detail.json()) as { body: string };
    expect(skill.body).toBe('do the demo');
  } finally {
    cleanup();
  }
});

test('SR6 — unknown route returns 404 with a helpful body', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    await using agent = await createAgent({
      provider: scripted([]),
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 's.sqlite'),
      loadSkillsFromDisk: false,
    });
    await using srv = startPolarisServer({ agent, port: 0 });
    const r = await fetch(`${srv.url.origin}/v1/missing`);
    expect(r.status).toBe(404);
    const body = (await r.json()) as { error: string };
    expect(body.error).toContain('no route');
  } finally {
    cleanup();
  }
});
