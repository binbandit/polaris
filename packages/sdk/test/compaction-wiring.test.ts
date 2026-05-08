import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  COMPACTION_MARKER,
  compactSession,
  createAgent,
  ZERO_USAGE,
  type NormalizedEvent,
  type Provider,
  type ProviderCapabilities,
  type StreamRequest,
} from '@/index.ts';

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

function recordingProvider(): { provider: Provider; requests: StreamRequest[] } {
  const requests: StreamRequest[] = [];
  return {
    requests,
    provider: {
      id: 'rec',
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
      async *stream(req: StreamRequest): AsyncIterable<NormalizedEvent> {
        requests.push(req);
        yield { type: 'text-delta', text: 'ok' };
        yield { type: 'message-end', usage: ZERO_USAGE, stopReason: 'end-turn' };
      },
    },
  };
}

function tmpRoot() {
  const cwd = mkdtempSync(`${tmpdir()}/polaris-compact-wire-`);
  return { cwd, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

test('post-compact run sees the summary + recent turns, not the rolled-up older turns', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    const { provider, requests } = recordingProvider();
    await using agent = await createAgent({
      provider,
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 's.sqlite'),
      loadSkillsFromDisk: false,
    });

    // Drive 5 real turns to seed the session.
    let sessionId: ReturnType<typeof agent.run> extends Promise<infer R>
      ? R extends { sessionId: infer S }
        ? S
        : never
      : never = (await agent.prompt('one')).sessionId;
    for (const text of ['two', 'three', 'four', 'five']) {
      await agent.run({ text, sessionId });
    }

    // Compact, keeping the latest 2 verbatim.
    await compactSession(
      { store: agent.sessions, bus: agent.bus },
      {
        sessionId,
        summarize: async () => 'compressed earlier conversation',
        keepRecent: 2,
      },
    );

    // Snapshot how many provider requests we've recorded so far.
    const requestsBefore = requests.length;

    // Next turn — buildHistory should slice at the compaction marker.
    await agent.run({ text: 'next', sessionId });

    // The most recent request's `messages` is the rebuilt history + the new user.
    const last = requests[requests.length - 1];
    expect(last).toBeDefined();
    expect(requests.length).toBe(requestsBefore + 1);

    // The history should start with the compaction turn (clean — no marker
    // prefix), then the kept recent turns, then the new user message.
    const msgs = last?.messages ?? [];
    // The first user message should be the rendered summary (not marker-prefixed).
    const firstUser = msgs.find((m) => m.role === 'user');
    expect(firstUser).toBeDefined();
    if (firstUser && typeof firstUser.content === 'string') {
      expect(firstUser.content.startsWith(COMPACTION_MARKER)).toBe(false);
      expect(firstUser.content).toContain('compressed earlier conversation');
    }

    // None of the rolled-up old user texts ('one', 'two', 'three') should
    // be in the history sent to the provider.
    const allText = JSON.stringify(msgs);
    expect(allText).not.toContain('"one"');
    expect(allText).not.toContain('"two"');
    expect(allText).not.toContain('"three"');
    // The recent kept turns (four, five) should still be present.
    expect(allText).toContain('four');
    expect(allText).toContain('five');
    // And the new message.
    expect(allText).toContain('next');
  } finally {
    cleanup();
  }
});
