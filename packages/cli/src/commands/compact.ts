import { defineCommand } from 'citty';
import pc from 'picocolors';
import {
  compactSession,
  createAgent,
  type ContentPart,
  type Provider,
  SessionId,
  type Turn,
  type TurnMessage,
} from '@polaris/sdk';
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '@polaris/provider-anthropic';

/**
 * `polaris compact` — collapse older turns of a session into a summary.
 *
 *   polaris compact --session abc123                 # compact, keep last 4
 *   polaris compact --session abc123 --keep-recent 2 # keep last 2
 *   polaris compact --session abc123 --preview       # show plan, don't write
 *
 * The default summarizer drives the configured Provider with a
 * compaction-specific system prompt. Pass --preview first if you want to
 * see what would change before committing.
 */
export const compactCommand = defineCommand({
  meta: {
    name: 'compact',
    description: 'Compact a session — summarize older turns to free context.',
  },
  args: {
    session: {
      type: 'string',
      alias: 's',
      description: 'Session id to compact. Required.',
      required: true,
    },
    'keep-recent': {
      type: 'string',
      description: 'Number of recent turns to keep verbatim. Default 4.',
    },
    preview: {
      type: 'boolean',
      description: 'Show the plan without writing the compaction to the session.',
    },
    plain: {
      type: 'boolean',
      description: 'Force plain output.',
    },
  },
  async run({ args }) {
    const useColor = !args.plain && (process.stdout.isTTY ?? false);
    const sessionId = SessionId(String(args.session));
    const keepRecent =
      args['keep-recent'] !== undefined ? Number(args['keep-recent']) : undefined;
    const preview = Boolean(args.preview);

    const provider = createAnthropicProvider();
    const cwd = process.cwd();
    await using agent = await createAgent({
      provider,
      cwd,
      defaultModel: DEFAULT_ANTHROPIC_MODEL,
      loadSkillsFromDisk: false,
    });

    const session = agent.sessions.getSession(sessionId);
    if (!session) {
      console.error(pc.red(`No session ${sessionId}.`));
      console.error(pc.dim('Run `polaris sessions list` to see available sessions.'));
      process.exit(1);
    }

    const turnsBefore = agent.sessions.listTurns(sessionId);
    if (turnsBefore.length === 0) {
      console.log(pc.dim('Session has no turns to compact.'));
      return;
    }

    if (useColor) {
      console.log(
        pc.dim(`Compacting session ${pc.cyan(sessionId.slice(0, 8))}`) +
          pc.dim(` (${turnsBefore.length} turns total, keeping ${keepRecent ?? 4} recent)...`),
      );
    }

    const result = await compactSession(
      { store: agent.sessions, bus: agent.bus },
      {
        sessionId,
        ...(keepRecent !== undefined ? { keepRecent } : {}),
        preview,
        summarize: makeProviderSummarizer(provider, DEFAULT_ANTHROPIC_MODEL),
      },
    );

    const tag = preview ? pc.yellow('[preview]') : pc.green('[compacted]');
    console.log('');
    console.log(`${tag} ${result.summarized} → 1 summary turn  (kept ${result.kept} recent)`);
    console.log(
      pc.dim(`        ${result.tokensBefore} → ${result.tokensAfter} tokens (~${shrinkPct(result.tokensBefore, result.tokensAfter)}% smaller)`),
    );
    if (preview) {
      console.log('');
      console.log(pc.bold('Summary preview'));
      console.log(pc.dim('─'.repeat(60)));
      console.log(result.summary);
      console.log(pc.dim('─'.repeat(60)));
      console.log(pc.dim('Re-run without --preview to apply.'));
    }
  },
});

function shrinkPct(before: number, after: number): number {
  if (before === 0) return 0;
  return Math.max(0, Math.round((1 - after / before) * 100));
}

/**
 * A summarizer that drives any Provider via its streaming Interface. The
 * system prompt is deliberately concise — we want a tight summary that
 * preserves the model's commitments to the user, not a transcript.
 */
function makeProviderSummarizer(provider: Provider, model: string) {
  return async (turns: readonly Turn[]): Promise<string> => {
    const transcript = turns
      .map((t, i) => {
        const u = renderMessage(t.request);
        const a = t.messages
          .map((m: TurnMessage) =>
            m.content
              .filter((p: ContentPart) => p.type === 'text')
              .map((p: ContentPart) => (p as { text: string }).text)
              .join(''),
          )
          .join('');
        return `### Turn ${i + 1}\nUser: ${u}\nAssistant: ${a}`;
      })
      .join('\n\n');

    const sys =
      'You compact agent transcripts. Produce a tight prose summary preserving:\n' +
      '1. Outstanding tasks and the user\'s goals\n' +
      '2. Decisions made and constraints surfaced\n' +
      '3. Files / commands / artefacts touched\n' +
      'Aim for ~6-10 sentences. No preamble, no headers.';

    const out: string[] = [];
    for await (const ev of provider.stream({
      model,
      messages: [{ role: 'user', content: transcript }],
      system: { text: sys },
    })) {
      if (ev.type === 'text-delta') out.push(ev.text);
    }
    return out.join('').trim();
  };
}

function renderMessage(request: import('@polaris/sdk').Message): string {
  if (request.role === 'user' && typeof request.content === 'string') {
    return request.content;
  }
  return '<non-text>';
}
