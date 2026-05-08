import type { ElicitFn, ElicitRequest, ElicitResponse } from '../types/tool.ts';

/**
 * An elicitation transport — what UI fields a tool needs are surfaced here.
 * The CLI/TUI implements one of these; tests use a programmable mock.
 */
export interface ElicitationTransport {
  prompt(request: ElicitRequest): Promise<ElicitResponse>;
}

/** Throws when no UI is connected — the default for headless --print runs. */
export const denyAllElicitation: ElicitationTransport = {
  async prompt() {
    return { action: 'cancel' };
  },
};

export function makeElicitFn(t: ElicitationTransport): ElicitFn {
  return (req) => t.prompt(req);
}
