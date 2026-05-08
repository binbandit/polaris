import { createSessionStore } from '@polaris/core';
import { defineCommand } from 'citty';
import pc from 'picocolors';

export const sessionsCommand = defineCommand({
  meta: {
    name: 'sessions',
    description: 'Manage saved sessions.',
  },
  subCommands: {
    list: defineCommand({
      meta: { name: 'list', description: 'List recent sessions.' },
      async run() {
        await using store = createSessionStore({
          path: `${process.cwd()}/.polaris/sessions.sqlite`,
        });
        const sessions = store.listSessions();
        if (sessions.length === 0) {
          console.log(pc.dim('no sessions yet.'));
          return;
        }
        for (const s of sessions) {
          const when = new Date(s.updatedAt).toISOString();
          console.log(`${pc.cyan(s.id.slice(0, 8))}  ${pc.dim(when)}  ${s.title}`);
        }
      },
    }),
    show: defineCommand({
      meta: { name: 'show', description: "Show a session's turns." },
      args: { id: { type: 'positional', required: true } },
      async run({ args }) {
        await using store = createSessionStore({
          path: `${process.cwd()}/.polaris/sessions.sqlite`,
        });
        const session = store.getSession(args.id as never);
        if (!session) {
          console.error(pc.red(`No session ${args.id}`));
          process.exit(1);
        }
        const turns = store.listTurns(session.id);
        console.log(pc.bold(session.title), pc.dim(`(${session.id})`));
        for (const t of turns) {
          console.log(
            `  ${pc.cyan(t.id.slice(0, 8))}  ${t.state}  ${pc.dim(`${t.usage.totalTokens} tok`)}`,
          );
        }
      },
    }),
  },
});
