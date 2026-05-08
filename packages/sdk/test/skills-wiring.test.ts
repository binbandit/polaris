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
  type Skill,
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

/** Recording provider — captures every StreamRequest so we can assert on system prompt. */
function recordingProvider(): {
  provider: Provider;
  requests: StreamRequest[];
} {
  const requests: StreamRequest[] = [];
  const provider: Provider = {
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
  };
  return { provider, requests };
}

function tmpRoot(): { cwd: string; cleanup: () => void } {
  const cwd = mkdtempSync(`${tmpdir()}/polaris-skills-wire-`);
  return { cwd, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

test('SDK skills wiring — an always-active skill lands in the system prompt', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    const recorder = recordingProvider();
    const greetSkill: Skill = {
      name: 'greet',
      description: 'Be polite',
      body: 'Always greet the user warmly.',
      always: true,
      source: 'inline',
    };
    await using agent = await createAgent({
      provider: recorder.provider,
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 'sessions.sqlite'),
      loadSkillsFromDisk: false,
      skills: [greetSkill],
    });
    await agent.prompt('hi');

    expect(recorder.requests.length).toBe(1);
    const sys = recorder.requests[0]?.system;
    expect(sys).toBeDefined();
    expect(sys?.text).toContain('<skill name="greet">');
    expect(sys?.text).toContain('Always greet the user warmly.');
  } finally {
    cleanup();
  }
});

test('SDK skills wiring — base system prompt is preserved alongside skills', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    const recorder = recordingProvider();
    await using agent = await createAgent({
      provider: recorder.provider,
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 'sessions.sqlite'),
      loadSkillsFromDisk: false,
      skills: [{ name: 'helper', description: '...', body: 'BODY', always: true, source: 'inline' }],
      system: { text: 'You are Polaris.' },
    });
    await agent.prompt('hi');

    const sys = recorder.requests[0]?.system?.text ?? '';
    expect(sys).toContain('You are Polaris.');
    expect(sys).toContain('<skill name="helper">');
    // Base prompt comes before skills.
    expect(sys.indexOf('You are Polaris.')).toBeLessThan(sys.indexOf('<skill'));
  } finally {
    cleanup();
  }
});

test('SDK skills wiring — no skills means no system prompt mutation', async () => {
  const { cwd, cleanup } = tmpRoot();
  try {
    const recorder = recordingProvider();
    await using agent = await createAgent({
      provider: recorder.provider,
      cwd,
      defaultModel: 'm',
      storagePath: resolve(cwd, 'sessions.sqlite'),
      loadSkillsFromDisk: false,
      system: { text: 'just this' },
    });
    await agent.prompt('hi');

    const sys = recorder.requests[0]?.system;
    expect(sys?.text).toBe('just this');
    expect(sys?.text).not.toContain('<skill');
    expect(sys?.text).not.toContain('<available-skills');
  } finally {
    cleanup();
  }
});
