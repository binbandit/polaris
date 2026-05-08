import type { Engine } from '../engine.ts';
import type { HookConfigEntry } from '../config/schema.ts';
import { HookId } from '../types/ids.ts';
import type { HookEvent, HookHandler, HookPayload, HookResult } from '../types/hooks.ts';
import { compileGlob } from '../glob.ts';

/**
 * Take the parsed `config.hooks` array and register each entry as a live
 * HookHandler that spawns the configured shell command when its event fires.
 *
 * The Module is the bridge between declarative config (data) and the
 * Engine's hook registry (behavior). Owned by the `'config'` source so
 * `engine.hooks.unregisterByOwner('config')` yanks every hook this
 * function registered — used by config hot-reload.
 *
 * Wire protocol (compatible with Claude Code's hook contract):
 *   stdin  : `{"event": "<event>", "payload": <event-payload>}\n`
 *   stdout : `{"action": "<action>", ...action-specific fields}`
 *
 * Recognized actions per event:
 *   tool.before    : continue | deny | rewrite-input | substitute
 *   message.before : continue | rewrite | cancel
 *   permission.ask : continue | preempt
 *   (any other)    : ignored
 */

export interface HooksFromConfigResult {
  readonly registered: number;
}

export interface RegisterConfigHooksOptions {
  /** cwd for the spawned commands. Defaults to engine.cwd. */
  readonly cwd?: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;

export function registerConfigHooks(
  engine: Engine,
  hooks: readonly HookConfigEntry[],
  opts: RegisterConfigHooksOptions = {},
): HooksFromConfigResult {
  const cwd = opts.cwd ?? engine.cwd;
  let registered = 0;
  for (const [i, entry] of hooks.entries()) {
    const id = HookId(`config.${entry.event}.${i}`);
    const toolMatcher = entry.toolMatch ? compileGlob(entry.toolMatch) : null;
    const timeoutMs = entry.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    const handler: HookHandler = {
      id,
      event: entry.event as HookEvent,
      source: 'config',
      ...(entry.priority !== undefined ? { priority: entry.priority } : {}),
      handler: async (payload) => {
        // toolMatch filter: only fires for matching tool names.
        if (toolMatcher && isToolEvent(entry.event)) {
          const toolName = (payload as { tool?: { name?: string } })?.tool?.name;
          if (toolName && !toolMatcher(toolName)) return undefined;
        }

        const stdinJson = buildHookStdin(entry.event as HookEvent, payload as HookPayload<HookEvent>);
        const result = await runShellHook(entry.command, stdinJson, { cwd, timeoutMs });

        if (result.kind === 'timeout' || result.kind === 'spawn-error') {
          engine.bus.emit('hook.fired', {
            hookId: String(id),
            event: entry.event,
            source: 'config',
            action: result.kind === 'timeout' ? 'timeout' : 'spawn-error',
            note: result.kind === 'timeout' ? `timed out after ${timeoutMs}ms` : result.message,
          });
          return undefined;
        }

        const parsed = parseHookStdout(result.stdout);
        if (!parsed || !parsed.action) return undefined;
        return mapResponseToResult(entry.event as HookEvent, parsed) as HookResult<HookEvent>;
      },
    };
    engine.hooks.register(handler);
    registered += 1;
  }
  return { registered };
}

function isToolEvent(event: string): boolean {
  return event === 'tool.before' || event === 'tool.after' || event === 'tool.error';
}

export interface HookStdinPayload {
  readonly event: string;
  readonly payload: unknown;
}

export function buildHookStdin<E extends HookEvent>(
  event: E,
  payload: HookPayload<E>,
): string {
  // The HookHandler dispatch passes the full payload object (including
  // class instances like ToolDef). JSON.stringify drops methods cleanly;
  // we want the data shape, not the executable surface.
  const wrapped: HookStdinPayload = { event, payload: stripFunctions(payload) };
  return `${JSON.stringify(wrapped)}\n`;
}

function stripFunctions(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(stripFunctions);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'function') continue;
    out[k] = stripFunctions(v);
  }
  return out;
}

export function parseHookStdout(stdout: string): { readonly action?: string; readonly [k: string]: unknown } | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as { readonly action?: string; readonly [k: string]: unknown };
    if (typeof parsed === 'object' && parsed !== null) return parsed;
    return null;
  } catch {
    return null;
  }
}

interface ShellHookSuccess {
  readonly kind: 'ok';
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}
interface ShellHookTimeout {
  readonly kind: 'timeout';
}
interface ShellHookSpawnError {
  readonly kind: 'spawn-error';
  readonly message: string;
}
type ShellHookResult = ShellHookSuccess | ShellHookTimeout | ShellHookSpawnError;

async function runShellHook(
  command: string,
  stdin: string,
  opts: { cwd: string; timeoutMs: number },
): Promise<ShellHookResult> {
  let proc: import('bun').Subprocess<'pipe', 'pipe', 'pipe'>;
  try {
    proc = Bun.spawn({
      cmd: ['bash', '-c', command],
      cwd: opts.cwd,
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      env: process.env,
    });
  } catch (e) {
    return { kind: 'spawn-error', message: (e as Error).message };
  }

  // Write stdin then close it so the script sees EOF.
  try {
    proc.stdin.write(stdin);
    proc.stdin.end();
  } catch (e) {
    return { kind: 'spawn-error', message: (e as Error).message };
  }

  // Race exit vs timeout. We can't safely await stdout.text() because
  // bash's grandchildren inherit the write end of the pipe — SIGKILLing
  // bash leaves the grandchild holding stdout open and the read never
  // sees EOF. So: collect output incrementally, stop when bash exits or
  // when we time out, whichever comes first.
  const stdoutChunks: Uint8Array[] = [];
  const stderrChunks: Uint8Array[] = [];
  const stdoutReader = proc.stdout.getReader();
  const stderrReader = proc.stderr.getReader();

  const drain = async (reader: ReadableStreamDefaultReader<Uint8Array>, sink: Uint8Array[]) => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sink.push(value);
      }
    } catch {
      // reader cancelled — fine, we're shutting down
    }
  };
  void drain(stdoutReader, stdoutChunks);
  void drain(stderrReader, stderrChunks);

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill('SIGKILL');
    } catch {
      // ignore
    }
    // Cancel readers so we don't hang on grandchildren keeping pipes open.
    void stdoutReader.cancel().catch(() => undefined);
    void stderrReader.cancel().catch(() => undefined);
  }, opts.timeoutMs);

  try {
    const exitCode = await proc.exited;
    if (timedOut) return { kind: 'timeout' };
    // Process exited cleanly — give readers a moment to drain remaining bytes.
    await Promise.race([
      Promise.all([
        // After the process exits, EOF should arrive promptly.
        // Wait briefly to collect trailing output.
        new Promise<void>((resolve) => setTimeout(resolve, 5)),
      ]),
    ]);
    void stdoutReader.cancel().catch(() => undefined);
    void stderrReader.cancel().catch(() => undefined);
    const stdout = new TextDecoder().decode(concat(stdoutChunks));
    const stderr = new TextDecoder().decode(concat(stderrChunks));
    return { kind: 'ok', stdout, stderr, exitCode };
  } finally {
    clearTimeout(timer);
  }
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let i = 0;
  for (const c of chunks) {
    out.set(c, i);
    i += c.byteLength;
  }
  return out;
}

/**
 * Map the parsed shell response onto the HookResult shape for the given
 * event. Unknown action / wrong-shape returns undefined (no interception).
 */
function mapResponseToResult(
  event: HookEvent,
  parsed: { readonly action?: string; readonly [k: string]: unknown },
): unknown {
  const action = parsed.action;
  if (event === 'tool.before') {
    switch (action) {
      case 'continue':
        return { action: 'continue' };
      case 'deny':
        return { action: 'deny', message: String(parsed.message ?? 'denied by hook') };
      case 'rewrite-input':
        return { action: 'rewrite-input', input: parsed.input, note: parsed.note as string | undefined };
      case 'substitute':
        return { action: 'substitute', output: parsed.output, note: parsed.note as string | undefined };
      default:
        return undefined;
    }
  }
  if (event === 'message.before') {
    switch (action) {
      case 'continue':
        return { action: 'continue' };
      case 'rewrite':
        return Array.isArray(parsed.messages)
          ? { action: 'rewrite', messages: parsed.messages }
          : undefined;
      case 'cancel':
        return { action: 'cancel', reason: String(parsed.reason ?? 'cancelled by hook') };
      default:
        return undefined;
    }
  }
  // Other events don't accept actionable returns — config hooks are
  // observers there. Fall through to undefined.
  return undefined;
}
