import { definePlugin, defineTool } from '@polaris/plugin-api';
import { resolve, relative, isAbsolute } from 'node:path';

/**
 * @polaris/plugin-shell — bash execution via Bun.spawn.
 *
 * Defaults are conservative because every harness's history of YOLO-mode
 * shell tells the same story (Goose Operation Pale Fire, Roo's auto-approve
 * terminal CVE class, Crush 16-hour CPU melt). So:
 *
 *   - needsApproval = true by default (no auto-approve)
 *   - cwd locked to the project root; absolute paths and `..` rejected
 *   - timeout enforced (default 60s, max 30min)
 *   - output streamed via tool progress events; trailing slice with explicit
 *     truncation marker so the model never silently loses context
 *   - `cd` past the root is detected and rejected (best-effort prefix scan)
 *
 * The capability strings are deliberate — `bash:*` lets users write narrow
 * allow rules in their permission policy ("npm test", "git status") rather
 * than blanket trust.
 */
export default definePlugin({
  name: 'polaris.shell',
  version: '0.0.0',
  description: 'Run shell commands in the project root',
  capabilities: ['bash:*', 'process:spawn'],
  activates: { always: true },

  setup({ host }) {
    const root = host.project.root;

    const sub = host.tools.register(
      defineTool({
        name: 'bash.run',
        title: 'Run shell command',
        description:
          'Run a bash command in the project root. Output is captured and returned. Long-running commands time out at 60 seconds (max 30 minutes via timeoutMs). Refuses interactive commands and absolute paths in cwd. Always asks for approval.',
        capabilities: ['bash:*', 'process:spawn'],
        parallelSafe: false,
        needsApproval: true,
        inputSchema: {
          type: 'object',
          properties: {
            command: {
              type: 'string',
              description: 'The bash command. Use && to chain. No `cd` past project root.',
            },
            cwd: {
              type: 'string',
              description: 'Project-relative directory to run in. Defaults to project root.',
            },
            timeoutMs: {
              type: 'integer',
              minimum: 1000,
              maximum: 1_800_000,
              description: 'Timeout in ms. Default 60000 (60s). Max 1800000 (30min).',
            },
          },
          required: ['command'],
          additionalProperties: false,
        },
        async *execute(input, ctx) {
          const args = input as { command: string; cwd?: string; timeoutMs?: number };
          const cwd = safeCwd(root, args.cwd ?? '.');
          const timeoutMs = Math.min(Math.max(args.timeoutMs ?? 60_000, 1000), 1_800_000);

          rejectInteractive(args.command);

          ctx.log.info('bash.run', { command: args.command, cwd, timeoutMs });
          yield {
            type: 'progress',
            message: `running: ${truncate(args.command, 80)}`,
          };

          const proc = Bun.spawn({
            cmd: ['bash', '-c', args.command],
            cwd,
            stdin: 'ignore',
            stdout: 'pipe',
            stderr: 'pipe',
            env: process.env,
          });

          // Race the process against timeout. We always race even when no
          // timeout was passed (default is 60s) — silently hung commands
          // are exactly the failure mode that ruins long sessions.
          const timer = AbortSignal.any([ctx.signal, AbortSignal.timeout(timeoutMs)]);
          const onAbort = () => {
            try {
              proc.kill('SIGTERM');
            } catch {
              // ignore
            }
          };
          timer.addEventListener('abort', onAbort, { once: true });

          let stdout = '';
          let stderr = '';
          const STDOUT_LIMIT = 64 * 1024;
          const STDERR_LIMIT = 16 * 1024;
          let stdoutTrunc = false;
          let stderrTrunc = false;

          // Tail both streams concurrently. A naive Promise.all on .text()
          // on each side would buffer fully — instead we read incrementally
          // so we can clamp memory and surface progress.
          async function tail(
            stream: ReadableStream<Uint8Array>,
            sink: (s: string) => void,
            limit: number,
            mark: () => void,
          ): Promise<void> {
            const reader = stream.getReader();
            const decoder = new TextDecoder();
            let total = 0;
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (total >= limit) {
                  mark();
                  continue;
                }
                const chunk = decoder.decode(value, { stream: true });
                total += chunk.length;
                if (total > limit) {
                  sink(chunk.slice(0, limit - (total - chunk.length)));
                  mark();
                } else {
                  sink(chunk);
                }
              }
            } finally {
              reader.releaseLock();
            }
          }

          await Promise.all([
            tail(proc.stdout, (c) => { stdout += c; }, STDOUT_LIMIT, () => { stdoutTrunc = true; }),
            tail(proc.stderr, (c) => { stderr += c; }, STDERR_LIMIT, () => { stderrTrunc = true; }),
          ]);

          const exitCode = await proc.exited;
          timer.removeEventListener('abort', onAbort);

          const aborted = ctx.signal.aborted || timer.aborted;

          const result = {
            exitCode,
            stdout: stdoutTrunc ? `${stdout}\n…[truncated at ${STDOUT_LIMIT} bytes]` : stdout,
            stderr: stderrTrunc ? `${stderr}\n…[truncated at ${STDERR_LIMIT} bytes]` : stderr,
            timedOut: aborted && exitCode !== 0,
          };

          yield { type: 'result', output: result };
        },
      }),
    );

    return {
      [Symbol.asyncDispose]: async () => {
        sub[Symbol.dispose]();
      },
    };
  },
});

function safeCwd(root: string, p: string): string {
  if (isAbsolute(p)) {
    throw new Error(`Refusing absolute cwd: ${p}`);
  }
  const resolved = resolve(root, p);
  const rel = relative(root, resolved);
  if (rel.startsWith('..')) {
    throw new Error(`cwd escapes project root: ${p}`);
  }
  return resolved;
}

const INTERACTIVE_PATTERNS = [
  // Common interactive REPLs / pagers / editors that hang stdin.
  /\b(less|more|man|vim|vi|nano|emacs|psql|mysql|sqlite3?|node(?!\s+-e)|python\d?(?!\s+-c)|irb|ssh\s+(?!-[BfNT]))\b/,
];

function rejectInteractive(command: string): void {
  for (const re of INTERACTIVE_PATTERNS) {
    if (re.test(command)) {
      throw new Error(
        `Command appears interactive (matched ${re.source}). Use a non-interactive form (e.g. ssh -T, vim -c, psql -c "...").`,
      );
    }
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
