import fsPlugin from '@polaris/plugin-fs';
import shellPlugin from '@polaris/plugin-shell';
import { createMcpPlugin } from '@polaris/mcp';
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '@polaris/provider-anthropic';
import type { SessionId as SessionIdT } from '@polaris/sdk';
import { createAgent, makeElicitFn, SessionId } from '@polaris/sdk';
import { defineCommand } from 'citty';
import pc from 'picocolors';
import { createTtyElicitation } from '../elicit.ts';
import { formatCost, formatUsage } from '../format.ts';

export const runCommand = defineCommand({
  meta: {
    name: 'run',
    description: 'Run a single prompt and stream the answer.',
  },
  args: {
    prompt: {
      type: 'positional',
      description: 'The prompt to send.',
      required: false,
    },
    model: {
      type: 'string',
      alias: 'm',
      description: 'Override default model.',
    },
    session: {
      type: 'string',
      alias: 's',
      description: 'Continue an existing session.',
    },
    plain: {
      type: 'boolean',
      description: 'Force plain output (no ANSI).',
    },
    print: {
      type: 'boolean',
      alias: 'p',
      description: 'Print final answer only; suppress live tool/usage chrome.',
    },
  },
  async run({ args }) {
    const rawPrompt: unknown = (args as { prompt?: unknown }).prompt;
    const prompt: string =
      typeof rawPrompt === 'string'
        ? rawPrompt
        : Array.isArray(rawPrompt)
          ? (rawPrompt as unknown[]).join(' ')
          : '';
    const text = prompt || (process.stdin.isTTY ? '' : await Bun.stdin.text());
    if (!text.trim()) {
      console.error(pc.red('No prompt provided. Pipe one in or pass it as an argument.'));
      process.exit(2);
    }

    const useColor = !args.plain && (process.stdout.isTTY ?? false);
    const live = !args.print && useColor;

    const provider = createAnthropicProvider();
    const cwd = process.cwd();

    await using agent = await createAgent({
      provider,
      plugins: [fsPlugin, shellPlugin, createMcpPlugin()],
      cwd,
      defaultModel: args.model ?? DEFAULT_ANTHROPIC_MODEL,
      elicit: makeElicitFn(createTtyElicitation()),
    });

    if (live) {
      using ms = agent.bus.on('mcp.stderr', (e) => {
        process.stdout.write(pc.dim(`[mcp:${e.server}/${e.stream}] ${e.bytes}\n`));
      });
      using md = agent.bus.on('mcp.diagnostic', (d) => {
        const tag = d.severity === 'error' ? pc.red('[mcp]') : pc.yellow('[mcp]');
        process.stdout.write(`${tag} ${d.server}: ${d.message}\n`);
      });
      void ms;
      void md;
    }

    const sessionId: SessionIdT | undefined = args.session
      ? SessionId(String(args.session))
      : undefined;

    if (live) {
      // Subscribe to stream events for incremental UI.
      using s1 = agent.bus.on('stream.event', (e) => {
        const ev = e.event;
        if (ev.type === 'text-delta') process.stdout.write(ev.text);
        else if (ev.type === 'thinking-delta') {
          process.stdout.write(pc.dim(ev.text));
        } else if (ev.type === 'tool-call-start') {
          process.stdout.write(pc.cyan(`\n[tool ${ev.name}]\n`));
        }
      });
      using s2 = agent.bus.on('tool.after', (e) => {
        process.stdout.write(pc.dim(`  ${e.tool} ok (${e.durationMs.toFixed(0)}ms)\n`));
      });
      using s3 = agent.bus.on('tool.error', (e) => {
        process.stdout.write(pc.red(`  ${e.tool} error: ${e.error.message}\n`));
      });
      using s4 = agent.bus.on('usage.tick', () => {
        // Reserved for the live cost meter chrome. M3.
      });
      void s1;
      void s2;
      void s3;
      void s4;
    }

    const result = await agent.run({
      text,
      sessionId,
      model: args.model,
      signal: AbortSignal.timeout(10 * 60 * 1000),
    });

    if (!live) {
      process.stdout.write(result.text);
    }
    process.stdout.write('\n');

    if (live) {
      const usage = formatUsage(result.usage);
      const cost = formatCost(result.costMicroUsd);
      console.log(
        pc.dim(
          `\n— ${usage} · ${cost} · ${result.toolCalls.length} tool calls · session ${result.sessionId.slice(0, 8)} —`,
        ),
      );
    }
  },
});
