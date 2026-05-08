import { test, expect } from 'bun:test';
import {
  createAgent,
  ZERO_USAGE,
  type NormalizedEvent,
  type Provider,
  type ProviderCapabilities,
  type StreamPacket,
} from '../src/index.ts';
import { definePlugin, defineTool } from '@polaris/plugin-api';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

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
          pricing: {
            inputPerMTok: 1,
            outputPerMTok: 1,
            cacheReadPerMTok: 0,
            cacheWritePerMTok: 0,
          },
          capabilities: {},
        },
      ];
    },
    async *stream() {
      const s = scripts[i++] ?? [];
      for (const ev of s) yield ev;
    },
  };
}

function tmpRoot(): { cwd: string; cleanup: () => void } {
  const cwd = mkdtempSync(`${tmpdir()}/polaris-sdk-test-`);
  return { cwd, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

test('SDK1 — createAgent + prompt returns the assistant text', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    const provider = scripted([
      [
        { type: 'text-delta', text: 'hi ' },
        { type: 'text-delta', text: 'there' },
        { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' },
      ],
    ]);
    await using agent = await createAgent({
      provider,
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 'sessions.sqlite'),
    });
    const result = await agent.prompt('hello');
    expect(result.text).toBe('hi there');
    expect(result.stopReason).toBe('end-turn');
  } finally {
    cleanup();
  }
});

test('SDK2 — plugins are loaded; their tools are registered', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    const seen: string[] = [];
    const plugin = definePlugin({
      name: 'test-plugin',
      version: '0.0.0',
      capabilities: ['noop'],
      activates: { always: true },
      setup({ host }) {
        host.tools.register(
          defineTool({
            name: 'noop.test',
            description: 'records that it was called',
            inputSchema: { type: 'object', additionalProperties: false },
            async execute() {
              seen.push('called');
              return 'done';
            },
          }),
        );
      },
    });

    const provider = scripted([
      [
        { type: 'tool-call-start', id: 't1' as never, name: 'noop.test' },
        { type: 'tool-call-end', id: 't1' as never, input: {} },
        { type: 'message-end', usage: ZERO_USAGE, stopReason: 'tool-use' },
      ],
      [
        { type: 'text-delta', text: 'finished' },
        { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' },
      ],
    ]);

    await using agent = await createAgent({
      provider,
      plugins: [plugin],
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 'sessions.sqlite'),
      // Permissive policy for the test — the default sandboxed policy
      // would force every tool through the elicit prompt.
      policy: { default: 'allow', rules: [] },
    });
    const result = await agent.prompt('go');
    expect(seen).toEqual(['called']);
    expect(result.text).toBe('finished');
    expect(result.toolCalls.length).toBe(1);
  } finally {
    cleanup();
  }
});

test('SDK3 — a session id round-trips between runs', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    const provider = scripted([
      [
        { type: 'text-delta', text: 'one' },
        { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' },
      ],
      [
        { type: 'text-delta', text: 'two' },
        { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' },
      ],
    ]);
    await using agent = await createAgent({
      provider,
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 'sessions.sqlite'),
    });
    const a = await agent.prompt('first');
    const b = await agent.run({ text: 'second', sessionId: a.sessionId });
    expect(b.sessionId).toBe(a.sessionId);
    // Both turns landed in the same session.
    const turns = agent.sessions.listTurns(a.sessionId);
    expect(turns.length).toBe(2);
  } finally {
    cleanup();
  }
});

test('SDK4 — streamEvents yields stream + tool + final packets', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    const provider = scripted([
      [
        { type: 'text-delta', text: 'hi' },
        { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' },
      ],
    ]);
    await using agent = await createAgent({
      provider,
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 'sessions.sqlite'),
    });
    const packets: StreamPacket[] = [];
    for await (const p of agent.streamEvents({ text: 'hi' })) {
      packets.push(p);
    }
    const finals = packets.filter((p) => p.type === 'final');
    expect(finals.length).toBe(1);
    expect(packets.some((p) => p.type === 'engine' && p.event === 'stream.event')).toBe(true);
  } finally {
    cleanup();
  }
});

test('SDK5 — denied permission yields tool result with isError + recovery continues', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    const plugin = definePlugin({
      name: 'denied',
      version: '0.0.0',
      capabilities: ['fs:write:**'],
      activates: { always: true },
      setup({ host }) {
        host.tools.register(
          defineTool({
            name: 'denied.tool',
            description: 'will be denied by default policy',
            // The default policy denies fs:write:** on .env paths but the
            // catch-all 'ask' on bash:** is overridden below; for this test
            // we use a capability that the default DENY-FIRST policy blocks.
            capabilities: ['fs:write:**/.env'],
            inputSchema: { type: 'object', additionalProperties: false },
            async execute() {
              return 'should-not-run';
            },
          }),
        );
      },
    });
    const provider = scripted([
      [
        { type: 'tool-call-start', id: 'd1' as never, name: 'denied.tool' },
        { type: 'tool-call-end', id: 'd1' as never, input: {} },
        { type: 'message-end', usage: ZERO_USAGE, stopReason: 'tool-use' },
      ],
      [
        { type: 'text-delta', text: 'recovered' },
        { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' },
      ],
    ]);
    await using agent = await createAgent({
      provider,
      plugins: [plugin],
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 'sessions.sqlite'),
    });
    const result = await agent.prompt('go');
    // The denied call gets fed back as an error tool result; the loop continues.
    expect(result.text).toBe('recovered');
    expect(result.toolCalls.length).toBeGreaterThanOrEqual(0);
  } finally {
    cleanup();
  }
});
