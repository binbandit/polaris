import { defineCommand } from 'citty';
import pc from 'picocolors';
import fsPlugin from '@polaris/plugin-fs';
import searchPlugin from '@polaris/plugin-search';
import shellPlugin from '@polaris/plugin-shell';
import { createMcpPlugin } from '@polaris/mcp';
import { createAgent, makeElicitFn, denyAllElicitation } from '@polaris/sdk';
import { startPolarisServer } from '@polaris/server';
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '@polaris/provider-anthropic';

/**
 * `polaris serve` — start the HTTP+SSE daemon. Same Engine the CLI runs
 * locally, exposed over the wire. Bind to localhost by default; pass
 * --hostname 0.0.0.0 to expose on the network.
 *
 * Auth is out of v1 scope. The shape of the protocol is deliberately
 * compatible with bearer tokens (Authorization header) so adding auth
 * is a small follow-up.
 */
export const serveCommand = defineCommand({
  meta: {
    name: 'serve',
    description: 'Start the HTTP+SSE daemon (one Engine, many surfaces).',
  },
  args: {
    port: {
      type: 'string',
      description: 'Port to bind. Default 9876. Pass 0 to let the OS pick.',
    },
    hostname: {
      type: 'string',
      description: 'Hostname to bind. Default localhost. Pass 0.0.0.0 to expose.',
    },
    'no-cors': {
      type: 'boolean',
      description: 'Disable CORS headers (CORS on by default for browser clients).',
    },
  },
  async run({ args }) {
    const provider = createAnthropicProvider();
    const cwd = process.cwd();

    const agent = await createAgent({
      provider,
      plugins: [fsPlugin, searchPlugin, shellPlugin, createMcpPlugin()],
      cwd,
      defaultModel: DEFAULT_ANTHROPIC_MODEL,
      // Server runs without a UI — every elicit defaults to deny so a
      // tool that wants approval doesn't hang the server. Real approval
      // flow goes through the wire protocol's permission endpoint (M2).
      elicit: makeElicitFn(denyAllElicitation),
    });

    const port = args.port !== undefined ? Number(args.port) : 9876;
    const server = startPolarisServer({
      agent,
      hostname: typeof args.hostname === 'string' ? args.hostname : 'localhost',
      port,
      cors: !args['no-cors'],
    });

    console.log(pc.cyan(`Polaris daemon listening on ${server.url.origin}`));
    console.log(pc.dim(`  GET  ${server.url.origin}/v1/health`));
    console.log(pc.dim(`  GET  ${server.url.origin}/v1/providers`));
    console.log(pc.dim(`  GET  ${server.url.origin}/v1/tools`));
    console.log(pc.dim(`  GET  ${server.url.origin}/v1/skills`));
    console.log(pc.dim(`  POST ${server.url.origin}/v1/sessions`));
    console.log(pc.dim(`  POST ${server.url.origin}/v1/sessions/:id/turns  (SSE)`));
    console.log('');
    console.log(pc.dim('Press Ctrl-C to stop.'));

    // Block until SIGINT / SIGTERM.
    await new Promise<void>((resolve) => {
      const stop = async () => {
        console.log(pc.dim('\nshutting down...'));
        await server.stop();
        await agent[Symbol.asyncDispose]();
        resolve();
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    });
  },
});
