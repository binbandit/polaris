import { test, expect } from 'bun:test';
import { resolve } from 'node:path';
import {
  createEngine,
  ToolCallId,
  TurnId,
  type ToolDef,
} from '../src/index.ts';
import { registerConfigHooks } from '../src/runtime/config-hooks.ts';

const HOOK_DIR = resolve(import.meta.dir, 'fixtures');

const dummyTool: ToolDef = {
  name: 'noop.test',
  description: '',
  inputSchema: { type: 'object', additionalProperties: false },
  async execute() {
    return null;
  },
};

test('HC1 — registerConfigHooks registers a HookHandler that fires on dispatch', async () => {
  await using engine = createEngine({ storagePath: ':memory:' });
  const result = registerConfigHooks(engine, [
    { event: 'tool.before', command: `bun run ${HOOK_DIR}/hook-continue.ts` },
  ]);
  expect(result.registered).toBe(1);
  expect(engine.hooks.list('tool.before').length).toBe(1);

  // The dispatch should run the hook to completion without throwing.
  const r = await engine.hooks.dispatch('tool.before', {
    toolCallId: ToolCallId('tc'),
    tool: dummyTool,
    input: {},
    turnId: TurnId('t'),
  });
  // Continue → undefined or {action:'continue'}; either way, no terminal action.
  expect(r === undefined || (r as { action: string }).action === 'continue').toBe(true);
});
