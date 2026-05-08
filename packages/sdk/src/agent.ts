import {
  COMPACTION_MARKER,
  composeSystemPrompt,
  computeCostMicroUsd,
  createEngine,
  denyAllElicitation,
  type ElicitFn,
  type Engine,
  type EngineEventMap,
  type EventBus,
  type HookRegistry,
  listTurnsSinceCompaction,
  loadPluginInto,
  loadSkillsDir,
  type Message,
  TurnId as mkTurnId,
  newId,
  type PermissionPolicy,
  PolarisError,
  type Provider,
  type ProviderRegistry,
  selectActiveSkills,
  type SessionId,
  type SessionStore,
  type SkillRegistry,
  type StopReason,
  type SystemPrompt,
  type ToolRegistry,
  type TurnId,
  type Usage,
  makeElicitFn,
  ZERO_USAGE,
} from '@polaris/core';
import type { PluginDefinition } from '@polaris/plugin-api';

const SDK_VERSION = '0.0.0';

/**
 * High-level façade. Sits on top of the Engine Module and adds:
 *   - per-turn session bookkeeping (createTurn → finishTurn → setHead → cumulative usage)
 *   - the `run` / `prompt` / `streamEvents` Interface most embedders want
 *   - history reconstruction from stored turns
 *
 * Anything *engine-shaped* — the bus, registries, matcher, runtime, loop —
 * comes straight from the Engine Module. Both this SDK Adapter and the
 * future server Adapter share that wiring.
 *
 *   const agent = await createAgent({ provider: anthropic(), plugins: [fs] });
 *   for await (const e of agent.streamEvents({ text: 'Hello!' })) console.log(e);
 */
export interface Agent extends AsyncDisposable {
  readonly bus: EventBus<EngineEventMap>;
  readonly tools: ToolRegistry;
  readonly hooks: HookRegistry;
  readonly providers: ProviderRegistry;
  readonly sessions: SessionStore;
  readonly skills: SkillRegistry;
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
  /**
   * Skills control. Defaults: load from .polaris/skills/ and .claude/skills/.
   * Pass `false` to skip auto-loading; pass an array to load explicit skills.
   */
  readonly loadSkillsFromDisk?: boolean;
  readonly skills?: ReadonlyArray<import('@polaris/core').Skill>;
}

export interface RunOptions {
  readonly text: string;
  readonly sessionId?: SessionId;
  readonly model?: string;
  readonly system?: SystemPrompt;
  readonly signal?: AbortSignal;
  readonly providerId?: string;
  readonly maxToolTurns?: number;
  readonly providerOptions?: import('@polaris/core').StreamRequest['providerOptions'];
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
  const engine: Engine = createEngine({
    cwd: opts.cwd,
    policy: opts.policy,
    storagePath: opts.storagePath,
  });

  const elicit: ElicitFn = opts.elicit ?? makeElicitFn(denyAllElicitation);

  if (opts.provider) {
    engine.providers.register(opts.provider, 'sdk');
  }

  // Load plugins eagerly. M1 will introduce lazy activation matching.
  for (const plugin of opts.plugins ?? []) {
    await loadPluginInto(engine, plugin, SDK_VERSION);
  }

  // Skills: explicit array > on-disk discovery (unless disabled).
  if (opts.skills && opts.skills.length > 0) {
    for (const s of opts.skills) engine.skills.register(s, 'sdk');
  } else if (opts.loadSkillsFromDisk !== false) {
    const loaded = loadSkillsDir(engine.cwd);
    for (const s of loaded.skills) engine.skills.register(s, 'fs');
    for (const d of loaded.diagnostics) {
      // Surface diagnostics on the engine bus so the host can render them.
      engine.bus.emit('error', new Error(`[skills:${d.source}] ${d.message}`));
    }
  }

  function pickProvider(id: string | undefined): Provider {
    if (id) {
      const p = engine.providers.get(id);
      if (!p) throw new PolarisError('PROVIDER_NOT_FOUND', `No provider with id '${id}'`);
      return p;
    }
    if (opts.provider) return opts.provider;
    const list = engine.providers.list();
    if (list.length === 0) throw new PolarisError('NO_PROVIDER', 'No provider configured');
    return list[0]!;
  }

  function pickModel(provider: Provider, override?: string): string {
    if (override) return override;
    if (opts.defaultModel) return opts.defaultModel;
    throw new PolarisError(
      'NO_DEFAULT_MODEL',
      `Set defaultModel in createAgent or pass model in run()`,
      { fields: { provider: provider.id } },
    );
  }

  async function getOrCreateSession(id?: SessionId): Promise<SessionId> {
    if (id) {
      const existing = engine.sessions.getSession(id);
      if (existing) return id;
    }
    const created = engine.sessions.createSession({ cwd: engine.cwd });
    engine.bus.emit('session.start', { sessionId: created.id });
    return created.id;
  }

  function buildHistory(sessionId: SessionId): readonly Message[] {
    // Slice at the most recent compaction so rolled-up turns never reach the
    // model. The compaction turn itself stays — its content is the summary
    // that anchors the new history root.
    const turns = listTurnsSinceCompaction(engine.sessions, sessionId);
    const history: Message[] = [];
    for (const t of turns) {
      history.push(renderTurnRequest(t.request));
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

  /**
   * Strip internal compaction metadata before sending the message to the
   * model. Storage format is:
   *
   *   line 0: COMPACTION_MARKER
   *   line 1: JSON header listing replaced turn ids
   *   line 2+: human-readable summary
   *
   * The model sees only line 2+.
   */
  function renderTurnRequest(request: Message): Message {
    if (
      request.role === 'user' &&
      typeof request.content === 'string' &&
      request.content.startsWith(COMPACTION_MARKER)
    ) {
      const lines = request.content.split('\n');
      // Skip marker (0) and JSON header (1). Trim leading blank lines from the
      // body so the model never sees orphan whitespace.
      const body = lines.slice(2).join('\n').trimStart();
      return { role: 'user', content: body };
    }
    return request;
  }

  /**
   * Build the system prompt for this turn: caller-supplied prompt + active
   * skills' bodies + a one-line index of remaining available skills.
   */
  function buildSystemPrompt(baseFromRun?: SystemPrompt): SystemPrompt | undefined {
    const allSkills = engine.skills.list();
    if (allSkills.length === 0) return baseFromRun ?? opts.system;
    const active = selectActiveSkills(allSkills);
    const composed = composeSystemPrompt((baseFromRun ?? opts.system)?.text, {
      active,
      available: allSkills,
    });
    if (!composed) return baseFromRun ?? opts.system;
    const cache = (baseFromRun ?? opts.system)?.cache;
    return cache ? { text: composed, cache } : { text: composed };
  }

  const agent: Agent = {
    bus: engine.bus,
    tools: engine.tools,
    hooks: engine.hooks,
    providers: engine.providers,
    sessions: engine.sessions,
    skills: engine.skills,

    async run(runOpts) {
      const provider = pickProvider(runOpts.providerId);
      const model = pickModel(provider, runOpts.model);
      const sessionId = await getOrCreateSession(runOpts.sessionId);
      const history = buildHistory(sessionId);
      const turn = engine.sessions.createTurn({
        sessionId,
        parent: engine.sessions.getSession(sessionId)?.headTurnId ?? null,
        request: { role: 'user', content: runOpts.text },
        model,
        providerId: provider.id,
      });
      engine.bus.emit('turn.start', { sessionId, turnId: turn.id });

      const signal = runOpts.signal ?? new AbortController().signal;
      const userMessage: Message = { role: 'user', content: runOpts.text };
      const pricing = (await provider.models()).find((m) => m.id === model)?.pricing;

      const system = buildSystemPrompt(runOpts.system);

      const result = await engine.loop.run({
        turnId: turn.id,
        provider,
        model,
        system,
        history,
        userMessage,
        cwd: engine.cwd,
        signal,
        elicit,
        providerOptions: runOpts.providerOptions,
        maxToolTurns: runOpts.maxToolTurns,
        reasoning: runOpts.reasoning,
        pricing,
      });

      engine.sessions.finishTurn(turn.id, {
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
      engine.sessions.setHead(sessionId, turn.id);
      engine.sessions.appendUsage(sessionId, result.usage);
      engine.bus.emit('turn.end', { sessionId, turnId: turn.id, usage: result.usage });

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
        engine.bus.on('stream.event', (e) =>
          enqueue({ type: 'engine', event: 'stream.event', payload: e }),
        ),
        engine.bus.on('tool.before', (e) =>
          enqueue({ type: 'engine', event: 'tool.before', payload: e }),
        ),
        engine.bus.on('tool.after', (e) =>
          enqueue({ type: 'engine', event: 'tool.after', payload: e }),
        ),
        engine.bus.on('tool.error', (e) =>
          enqueue({ type: 'engine', event: 'tool.error', payload: e }),
        ),
        engine.bus.on('usage.tick', (e) =>
          enqueue({ type: 'engine', event: 'usage.tick', payload: e }),
        ),
        engine.bus.on('hook.fired', (e) =>
          enqueue({ type: 'engine', event: 'hook.fired', payload: e }),
        ),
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
      await engine[Symbol.asyncDispose]();
    },
  };

  return agent;
}
