import type { Engine } from '../engine.ts';
import type { HookConfigEntry } from '../config/schema.ts';
import { HookId } from '../types/ids.ts';
import type { HookEvent, HookHandler, HookPayload, HookResult } from '../types/hooks.ts';

/**
 * Take the parsed `config.hooks` array and register each entry as a live
 * HookHandler that spawns the configured shell command when its event fires.
 *
 * The Module is the bridge between declarative config (data) and the
 * Engine's hook registry (behavior). Owned by the `'config'` source so
 * `engine.hooks.unregisterByOwner('config')` yanks every hook this
 * function registered — useful for hot-reloading the config file.
 */
export interface HooksFromConfigResult {
  readonly registered: number;
}

export interface RegisterConfigHooksOptions {
  /** cwd for the spawned commands. Defaults to engine.cwd. */
  readonly cwd?: string;
}

export function registerConfigHooks(
  engine: Engine,
  hooks: readonly HookConfigEntry[],
  _opts: RegisterConfigHooksOptions = {},
): HooksFromConfigResult {
  let registered = 0;
  for (const [i, entry] of hooks.entries()) {
    const id = HookId(`config.${entry.event}.${i}`);
    const handler: HookHandler = {
      id,
      event: entry.event as HookEvent,
      source: 'config',
      ...(entry.priority !== undefined ? { priority: entry.priority } : {}),
      handler: async () => {
        // HC2-HC5 land on top of this stub.
        return undefined;
      },
    };
    engine.hooks.register(handler);
    registered += 1;
  }
  return { registered };
}

/**
 * Build the JSON payload sent to the hook's stdin. Adds a stable shape
 * the shell script can rely on regardless of which event fired.
 */
export interface HookStdinPayload {
  readonly event: string;
  readonly payload: unknown;
}

export function buildHookStdin<E extends HookEvent>(
  event: E,
  payload: HookPayload<E>,
): string {
  const wrapped: HookStdinPayload = { event, payload };
  return `${JSON.stringify(wrapped)}\n`;
}

/** Parse the hook stdout JSON; ignore stderr text. */
export function parseHookStdout(stdout: string): { readonly action?: string } | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as { readonly action?: string };
    if (typeof parsed === 'object' && parsed !== null) return parsed;
    return null;
  } catch {
    return null;
  }
}

void undefined as unknown as HookResult<HookEvent>; // silence unused import
