import { test, expect } from 'bun:test';
import {
  createEventBus,
  createHookRegistry,
  createMatcher,
  createToolRuntime,
  DEFAULT_POLICY,
  validateJsonSchema,
  ToolCallId,
  TurnId,
  type EngineEventMap,
  type ElicitFn,
  type ToolDef,
} from '../src/index.ts';

const okTool: ToolDef = {
  name: 'noop.ok',
  description: 'no-op',
  inputSchema: { type: 'object', additionalProperties: false },
  capabilities: ['noop'],
  needsApproval: true,
  async execute() {
    return { ok: true };
  },
};

function setup(elicit: ElicitFn) {
  const bus = createEventBus<EngineEventMap>();
  const hooks = createHookRegistry(bus);
  const matcher = createMatcher(DEFAULT_POLICY);
  const runtime = createToolRuntime({ bus, hooks, matcher, validate: validateJsonSchema });
  const ctrl = new AbortController();
  return {
    bus,
    runtime,
    invoke(tool: ToolDef, input: unknown) {
      return runtime.invoke({
        tool,
        toolCallId: ToolCallId('tc-1'),
        turnId: TurnId('t-1'),
        input,
        cwd: '/tmp',
        signal: ctrl.signal,
        elicit,
      });
    },
  };
}

test('approval — accept proceeds and runs the tool', async () => {
  const accepts: string[] = [];
  const elicit: ElicitFn = async (req) => {
    accepts.push(req.message);
    return { action: 'accept' };
  };
  const { invoke } = setup(elicit);
  const result = await invoke(okTool, {});
  expect(result.status).toBe('ok');
  expect(accepts.length).toBe(1);
  expect(accepts[0]).toContain('noop.ok');
});

test('approval — decline returns denied without running execute', async () => {
  let executed = false;
  const tool: ToolDef = {
    ...okTool,
    async execute() {
      executed = true;
      return {};
    },
  };
  const elicit: ElicitFn = async () => ({ action: 'decline' });
  const { invoke } = setup(elicit);
  const result = await invoke(tool, {});
  expect(result.status).toBe('denied');
  if (result.status === 'denied') {
    expect(result.reason).toContain('declined');
  }
  expect(executed).toBe(false);
});

test('approval — cancel returns denied with cancel reason', async () => {
  const elicit: ElicitFn = async () => ({ action: 'cancel' });
  const { invoke } = setup(elicit);
  const result = await invoke(okTool, {});
  expect(result.status).toBe('denied');
  if (result.status === 'denied') {
    expect(result.reason).toContain('cancel');
  }
});

test('approval — function-form needsApproval can skip the prompt', async () => {
  let asked = false;
  const elicit: ElicitFn = async () => {
    asked = true;
    return { action: 'accept' };
  };
  const tool: ToolDef = {
    ...okTool,
    needsApproval: () => false, // never ask
    capabilities: ['fs:read:**'], // matched by DEFAULT_POLICY allow rule
  };
  const { invoke } = setup(elicit);
  const result = await invoke(tool, {});
  expect(result.status).toBe('ok');
  expect(asked).toBe(false);
});

test('permission.ask + permission.decided events are surfaced', async () => {
  const events: string[] = [];
  const elicit: ElicitFn = async () => ({ action: 'accept' });
  const { bus, invoke } = setup(elicit);
  bus.on('permission.ask', (e) => events.push(`ask:${e.tool}`));
  bus.on('permission.decided', (e) => events.push(`decided:${e.decision.outcome}:${e.decision.source}`));
  await invoke(okTool, {});
  // The matcher emits 'decided' first (default deny → must-ask),
  // then 'ask', then 'decided' again with outcome=allow source=user.
  expect(events).toContain('ask:noop.ok');
  expect(events).toContain('decided:allow:user');
});
