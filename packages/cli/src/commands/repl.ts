import fsPlugin from '@polaris/plugin-fs';
import searchPlugin from '@polaris/plugin-search';
import shellPlugin from '@polaris/plugin-shell';
import { createMcpPlugin } from '@polaris/mcp';
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '@polaris/provider-anthropic';
import {
  createAgent,
  loadProjectConfig,
  makeElicitFn,
} from '@polaris/sdk';
import { createCalmRenderer, renderStatusLine } from '@polaris/tui';
import { defineCommand } from 'citty';
import pc from 'picocolors';
import { createInterface } from 'node:readline';
import { createTtyElicitation } from '@/elicit.ts';

/**
 * `polaris` no-args on a TTY → calm interactive REPL.
 *
 * Bare-bones loop: read a line, run the agent, repeat. The calm renderer
 * subscribes to the bus once and writes presenter output as events arrive.
 * Stays simple on purpose — flicker-free, copy-paste-friendly, scroll-
 * respecting. No screen management, no animation, no second-class plain
 * mode. The visible contract is the same one TUI tests pin.
 *
 * Existing `polaris run "..."` and `polaris -p "..."` keep their headless
 * behavior; this is the dedicated TTY interaction surface.
 */
export const replCommand = defineCommand({
  meta: {
    name: 'repl',
    description: 'Calm interactive REPL — the default for `polaris` on a TTY.',
  },
  args: {
    model: { type: 'string', alias: 'm', description: 'Override the default model.' },
    provider: {
      type: 'string',
      description: 'Provider id (anthropic). More wired in via `polaris run`.',
    },
    budget: {
      type: 'string',
      description: 'Cost budget in USD across the session. Default: unlimited.',
    },
  },
  async run({ args }) {
    if (!process.stdin.isTTY) {
      console.error(pc.red('REPL requires an interactive terminal.'));
      process.exit(2);
    }

    const cwd = process.cwd();
    const cfg = loadProjectConfig(cwd);

    // For now the REPL only ships an Anthropic provider — the run command
    // has the full provider matrix; we'll graduate this when the TUI is
    // ready for provider-pickers etc.
    const provider = createAnthropicProvider();
    const defaultModel = args.model ?? DEFAULT_ANTHROPIC_MODEL;

    await using agent = await createAgent({
      provider,
      plugins: [
        fsPlugin,
        searchPlugin,
        shellPlugin,
        createMcpPlugin({
          servers: cfg.config.mcpServers as Record<string, never>,
        }),
      ],
      cwd,
      defaultModel,
      elicit: makeElicitFn(createTtyElicitation()),
      ...(cfg.config.permissions ? { policy: cfg.config.permissions } : {}),
    });

    const modelInfo = (await provider.models()).find((m) => m.id === defaultModel);
    const budgetUsd = args.budget !== undefined ? Number(args.budget) : undefined;
    const budgetMicroUsd =
      budgetUsd !== undefined && budgetUsd > 0
        ? Math.round(budgetUsd * 1_000_000)
        : undefined;

    const width = process.stdout.columns ?? 80;
    using renderer = createCalmRenderer({
      bus: agent.bus,
      write: (s) => process.stdout.write(s),
      width,
      ...(modelInfo?.contextWindow ? { contextWindow: modelInfo.contextWindow } : {}),
      ...(budgetMicroUsd !== undefined ? { budgetMicroUsd } : {}),
    });
    void renderer;

    // One-time welcome — calm, copy-friendly, no animation.
    const welcome = [
      pc.dim('polaris'),
      pc.dim(`model  ${defaultModel}`),
      pc.dim(modelInfo?.contextWindow ? `ctx    ${modelInfo.contextWindow.toLocaleString()} tokens` : ''),
      pc.dim('exit with /exit or Ctrl-D'),
      '',
    ]
      .filter(Boolean)
      .join('\n');
    process.stdout.write(`${welcome}\n`);

    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });

    let aborted = false;
    process.on('SIGINT', () => {
      aborted = true;
      process.stdout.write('\n');
    });

    while (!aborted) {
      const line: string | null = await new Promise((resolve) => {
        rl.question('you  >  ', (answer) => resolve(answer));
        rl.once('close', () => resolve(null));
      });
      if (line === null) break;
      const trimmed = line.trim();
      if (trimmed === '' ) continue;
      if (trimmed === '/exit' || trimmed === '/quit') break;
      if (trimmed === '/help' || trimmed === '?') {
        process.stdout.write(
          [
            '  /exit        leave the REPL',
            '  /help        this list',
            '',
          ].join('\n'),
        );
        continue;
      }

      try {
        await agent.run({ text: trimmed });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        process.stdout.write(pc.red(`  error  ·  ${msg}\n`));
      }
      // Status hint on a fresh line after every turn.
      process.stdout.write(`${pc.dim(renderStatusLine({ costMicroUsd: 0, ...(budgetMicroUsd !== undefined ? { budgetMicroUsd } : {}) }))}\n\n`);
    }

    rl.close();
    process.stdout.write(pc.dim('\nbye.\n'));
  },
});
