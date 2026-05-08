import { defineCommand } from 'citty';
import { compactCommand } from './compact.ts';
import { devCommand } from './dev.ts';
import { replCommand } from './repl.ts';
import { runCommand } from './run.ts';
import { serveCommand } from './serve.ts';
import { sessionsCommand } from './sessions.ts';
import { skillsCommand } from './skills.ts';

const VERSION = '0.0.0';

export const polarisCommand = defineCommand({
  meta: {
    name: 'polaris',
    version: VERSION,
    description:
      "A CLI agent harness that's actually good. Multi-provider, plugin-native, calm-by-default.",
  },
  args: {
    print: {
      type: 'boolean',
      alias: 'p',
      description: 'Headless mode — write the assistant response to stdout and exit.',
    },
    session: {
      type: 'string',
      alias: 's',
      description: 'Continue an existing session by id.',
    },
    model: {
      type: 'string',
      alias: 'm',
      description: 'Override the default model.',
    },
    plain: {
      type: 'boolean',
      description: 'Force plain output (no ANSI, no animations). Auto-detected for non-TTY.',
    },
  },
  subCommands: {
    run: runCommand,
    repl: replCommand,
    serve: serveCommand,
    sessions: sessionsCommand,
    skills: skillsCommand,
    compact: compactCommand,
    dev: devCommand,
  },
  async run(ctx) {
    // citty calls this when no subcommand matched. If the user passed any
    // positional args (or --print), treat it as a shorthand for `run`.
    const positionals = (ctx.rawArgs ?? []).filter((a) => !a.startsWith('-'));
    const knownSubcommands = new Set([
      'run',
      'repl',
      'serve',
      'sessions',
      'skills',
      'compact',
      'dev',
    ]);
    const isSubcommand = positionals[0] !== undefined && knownSubcommands.has(positionals[0]);
    if (isSubcommand) return; // subcommand already ran

    const prompt = positionals.join(' ').trim();
    if (prompt || ctx.args.print) {
      await runCommand.run!({
        ...ctx,
        args: {
          ...ctx.args,
          _: [prompt],
          prompt,
        },
      } as never);
      return;
    }

    // No prompt + TTY → launch the calm REPL (M3 default).
    // No prompt + non-TTY (CI, pipes, scripts) → print help.
    const isTty = Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY);
    if (isTty) {
      await replCommand.run!({ ...ctx, args: { ...ctx.args } } as never);
      return;
    }

    console.log('Polaris', VERSION);
    console.log('');
    console.log('  polaris                            # interactive REPL (TTY)');
    console.log('  polaris -p "your prompt"           # headless, prints answer');
    console.log('  polaris run "your prompt"          # same as above');
    console.log('  polaris repl                       # interactive REPL explicitly');
    console.log('  polaris sessions list              # list past sessions');
    console.log('  polaris skills list                # list loaded skills');
    console.log('  polaris serve                      # HTTP+SSE daemon for IDE/web/etc');
    console.log('  polaris compact -s <id>            # compact older turns into a summary');
    console.log('  polaris dev plugin <name>          # scaffold a new plugin');
    console.log('');
    console.log('Set ANTHROPIC_API_KEY to enable the default provider.');
  },
});
