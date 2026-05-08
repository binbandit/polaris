import {
  type AgentLoop,
  computeCostMicroUsd,
  createAgentLoop,
  createEventBus,
  createHookRegistry,
  createMatcher,
  createPluginHost,
  createProviderRegistry,
  createSessionStore,
  createToolRegistry,
  createToolRuntime,
  DEFAULT_POLICY,
  denyAllElicitation,
  type ElicitFn,
  type EngineEventMap,
  type EventBus,
  type HookRegistry,
  type Message,
  makeElicitFn,
  TurnId as mkTurnId,
  newId,
  type PermissionPolicy,
  PolarisError,
  type Provider,
  type ProviderRegistry,
  type SessionId,
  type SessionStore,
  type StopReason,
  type SystemPrompt,
  type ToolRegistry,
  type TurnId,
  type Usage,
  validateJsonSchema,
  ZERO_USAGE,
} from '@polaris/core';
import type { PluginDefinition } from '@polaris/plugin-api';

/**
 * High-level façade. Wires the engine pieces together with sane defaults so
 * an SDK consumer can get to "run a prompt" in three lines:
 *
 *   const agent = await createAgent({ provider: anthropic(), plugins: [fs] });
 *   for await (const e of agent.streamPrompt('Hello!')) console.log(e);
 */
export interface Agent extends AsyncDisposable {
  readonly bus: EventBus<EngineEventMap>;
  readonly tools: ToolRegistry;
  readonly hooks: HookRegistry;
  readonly providers: ProviderRegistry;
  readonly sessions: SessionStore;
  /** Runs a turn against the active session and returns a final summary. */
  run(opts: RunOptions): Promise<RunResult>;
  /** Streams normalized events for a turn. */
  streamEvents(opts: RunOptions): AsyncIterable<StreamPacket>;
  /** Convenience for one-shot prompts. */
  prompt(text: string, opts?: Partial<RunOptions>): Promise<RunResult>;
}

export interface AgentOptions {
  /** The default provider; required unless you only register providers via plugins. */
  readonly provider?: Provider;
  /** Plugins to load eagerly. Built-ins go here too. */
  readonly plugins?: readonly PluginDefinition[];
  /** Permission policy. Defaults to DEFAULT_POLICY (sandboxed-by-default). */
  readonly policy?: PermissionPolicy;
  /** Project root. Defaults to `process.cwd()`. */
  readonly cwd?: string;
  /** SQLite path, or `:memory:`. Defaults to `<cwd>/.polaris/sessions.sqlite`. */
  readonly storagePath?: string;
  /** Default model id. */
  readonly defaultModel?: string;
  /** UI elicitation transport — required for tools that ask the user. */
  readonly elicit?: ElicitFn;
  /** System prompt applied to every turn unless overridden. */
  readonly system?: SystemPrompt;
}

export interface RunOptions {
  /** User input text. */
  readonly text: string;
  /** Existing session id, or omit to start a new one. */
  readonly sessionId?: SessionId;
  /** Override model for this turn. */
  readonly model?: string;
  /** Optional override system prompt. */
  readonly system?: SystemPrompt;
  /** Cancel via signal. */
  readonly signal?: AbortSignal;
  /** Override provider id (must be registered). */
  readonly providerId?: string;
  /** Tool-turn cap. */
  readonly maxToolTurns?: number;
  /** Provider-specific knobs. */
  readonly providerOptions?: import('@polaris/core').StreamRequest['providerOptions'];
  /** Reasoning. */
  readonly reasoning?: import('@polaris/core').StreamRequest['reasoning'];
}

export interface RunResult {
  readonly sessionId: SessionId;
  readonly turnId: TurnId;
  readonly text: string;
  readonly usage: Usage;
  readonly costMicroUsd: number;
  readonly stopReason: StopReason;
  readonly toolCalls: ReadonlyArray<{
    readonly name: string;
    readonly durationMs: number;
    readonly isError: boolean;
  }>;
}

export type StreamPacket =
  | { readonly type: 'engine'; readonly event: keyof EngineEventMap; readonly payload: unknown }
  | { readonly type: 'final'; readonly result: RunResult };

export async function createAgent(opts: AgentOptions): Promise<Agent> {
  const cwd = opts.cwd ?? process.cwd();
  const polarisDir = `${cwd}/.polaris`;
  await Bun.write(`${polarisDir}/.keep`, ''); // ensures dir exists
  const storagePath = opts.storagePath ?? `${polarisDir}/sessions.sqlite`;

  const bus = createEventBus<EngineEventMap>();
  const tools = createToolRegistry();
  const hooks = createHookRegistry(bus);
  const providers = createProviderRegistry();
  const matcher = createMatcher(opts.policy ?? DEFAULT_POLICY);
  const sessions = createSessionStore({ path: storagePath });
  const elicit: ElicitFn = opts.elicit ?? makeElicitFn(denyAllElicitation);

  if (opts.provider) {
    providers.register(opts.provider, 'sdk');
  }

  // Load plugins eagerly. M1 will introduce lazy activation matching.
  for (const plugin of opts.plugins ?? []) {
    const host = createPluginHost({
      polarisVersion: '0.0.0',
      project: { root: cwd, polarisDir, cwd },
      toolRegistry: tools,
      hookRegistry: hooks,
      providers,
      bus,
      pluginId: plugin.name,
      grantedEnv: collectEnvCaps(plugin.capabilities ?? []),
    });
    try {
      await plugin.setup({ host, settings: undefined as never, log: host.log });
      bus.emit('plugin.loaded', { id: plugin.name, version: plugin.version });
    } catch (e) {
      const err =
        e instanceof PolarisError
          ? e
          : new PolarisError('PLUGIN_SETUP_FAILED', (e as Error).message, { cause: e });
      bus.emit('plugin.error', { id: plugin.name, error: err });
    }
  }

  const toolRuntime = createToolRuntime({
    bus,
    hooks,
    matcher,
    validate: validateJsonSchema,
  });

  const loop: AgentLoop = createAgentLoop({ bus, tools, toolRuntime, hooks });

  function pickProvider(id: string | undefined): Provider {
    if (id) {
      const p = providers.get(id);
      if (!p) throw new PolarisError('PROVIDER_NOT_FOUND', `No provider with id '${id}'`);
      return p;
    }
    if (opts.provider) return opts.provider;
    const list = providers.list();
    if (list.length === 0) throw new PolarisError('NO_PROVIDER', 'No provider configured');
    return list[0]!;
  }

  function pickModel(provider: Provider, override?: string): string {
    if (override) return override;
    if (opts.defaultModel) return opts.defaultModel;
    // Best-effort: use the first model the provider declares.
    // The CLI/SDK should set defaultModel explicitly for predictability.
    throw new PolarisError(
      'NO_DEFAULT_MODEL',
      `Set defaultModel in createAgent or pass model in run()`,
      { fields: { provider: provider.id } },
    );
  }

  async function getOrCreateSession(id?: SessionId): Promise<SessionId> {
    if (id) {
      const existing = sessions.getSession(id);
      if (existing) return id;
    }
    const created = sessions.createSession({ cwd });
    bus.emit('session.start', { sessionId: created.id });
    return created.id;
  }

  function buildHistory(sessionId: SessionId): readonly Message[] {
    const turns = sessions.listTurns(sessionId);
    const history: Message[] = [];
    for (const t of turns) {
      history.push(t.request);
      for (const m of t.messages) {
        // Stored content carries only assistant-allowed parts (text/thinking/
        // tool-use). The cast pacifies TS without losing safety: the writer
        // (this file's run() below) only persists those types.
        history.push({
          role: 'assistant',
          content: m.content as ReadonlyArray<
            | import('@polaris/core').TextPart
            | import('@polaris/core').ThinkingPart
            | import('@polaris/core').ToolUsePart
          >,
        });
      }
      // Tool results would need to be threaded back here in M1.
    }
    return history;
  }

  const agent: Agent = {
    bus,
    tools,
    hooks,
    providers,
    sessions,
    async run(runOpts) {
      const provider = pickProvider(runOpts.providerId);
      const model = pickModel(provider, runOpts.model);
      const sessionId = await getOrCreateSession(runOpts.sessionId);
      const history = buildHistory(sessionId);
      const turn = sessions.createTurn({
        sessionId,
        parent: sessions.getSession(sessionId)?.headTurnId ?? null,
        request: { role: 'user', content: runOpts.text },
        model,
        providerId: provider.id,
      });
      bus.emit('turn.start', { sessionId, turnId: turn.id });

      const signal = runOpts.signal ?? new AbortController().signal;
      const userMessage: Message = { role: 'user', content: runOpts.text };

      const pricing = (await provider.models()).find((m) => m.id === model)?.pricing;

      const result = await loop.run({
        turnId: turn.id,
        provider,
        model,
        system: runOpts.system ?? opts.system,
        history,
        userMessage,
        cwd,
        signal,
        elicit,
        providerOptions: runOpts.providerOptions,
        maxToolTurns: runOpts.maxToolTurns,
        reasoning: runOpts.reasoning,
        pricing,
      });

      sessions.finishTurn(turn.id, {
        state: result.stopReason === 'cancelled' ? 'cancelled' : 'done',
        stopReason: result.stopReason,
        usage: result.usage,
        messages: result.messages.map((m) => ({
          id: mkTurnId(newId()) as unknown as import('@polaris/core').MessageId,
          content: m.content,
          model,
          stopReason: result.stopReason,
          usage: ZERO_USAGE,
        })),
        toolCalls: result.toolCalls.map((tc) => ({
          id: tc.id,
          messageId: mkTurnId(newId()) as unknown as import('@polaris/core').MessageId,
          name: tc.name,
          input: tc.input,
          output: tc.output,
          isError: tc.isError,
          startedAt: 0,
          endedAt: 0,
          durationMs: tc.durationMs,
          approval: null,
        })),
      });
      sessions.setHead(sessionId, turn.id);
      sessions.appendUsage(sessionId, result.usage);
      bus.emit('turn.end', { sessionId, turnId: turn.id, usage: result.usage });

      // Concatenate assistant text for the convenient `text` return.
      const text = result.messages
        .flatMap((m) => m.content)
        .filter((p) => p.type === 'text')
        .map((p) => (p as { text: string }).text)
        .join('');

      const cost = pricing ? computeCostMicroUsd(result.usage, pricing) : 0;
      return {
        sessionId,
        turnId: turn.id,
        text,
        usage: result.usage,
        costMicroUsd: cost,
        stopReason: result.stopReason,
        toolCalls: result.toolCalls.map((tc) => ({
          name: tc.name,
          durationMs: tc.durationMs,
          isError: tc.isError,
        })),
      };
    },
    async *streamEvents(runOpts) {
      const queue: StreamPacket[] = [];
      let resolve: (() => void) | null = null;
      let done = false;

      function nudge(): void {
        const r = resolve;
        resolve = null;
        r?.();
      }
      function enqueue(p: StreamPacket): void {
        queue.push(p);
        nudge();
      }

      const subs = [
        bus.on('stream.event', (e) =>
          enqueue({ type: 'engine', event: 'stream.event', payload: e }),
        ),
        bus.on('tool.before', (e) => enqueue({ type: 'engine', event: 'tool.before', payload: e })),
        bus.on('tool.after', (e) => enqueue({ type: 'engine', event: 'tool.after', payload: e })),
        bus.on('tool.error', (e) => enqueue({ type: 'engine', event: 'tool.error', payload: e })),
        bus.on('usage.tick', (e) => enqueue({ type: 'engine', event: 'usage.tick', payload: e })),
        bus.on('hook.fired', (e) => enqueue({ type: 'engine', event: 'hook.fired', payload: e })),
      ];

      const finalP = agent
        .run(runOpts)
        .then((res) => {
          enqueue({ type: 'final', result: res });
          done = true;
        })
        .catch((e) => {
          done = true;
          nudge();
          throw e;
        });

      try {
        while (!done || queue.length > 0) {
          if (queue.length > 0) {
            yield queue.shift()!;
            continue;
          }
          await new Promise<void>((r) => {
            resolve = r;
          });
        }
        await finalP;
      } finally {
        for (const s of subs) s.dispose();
      }
    },
    async prompt(text, opts) {
      return agent.run({ text, ...opts });
    },
    async [Symbol.asyncDispose]() {
      bus.clear();
      await sessions[Symbol.asyncDispose]();
    },
  };

  return agent;
}

function collectEnvCaps(caps: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const c of caps) {
    if (c.startsWith('env:')) out.add(c.slice(4));
  }
  return out;
}
