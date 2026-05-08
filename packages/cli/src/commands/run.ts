import fsPlugin from '@polaris/plugin-fs';
import searchPlugin from '@polaris/plugin-search';
import shellPlugin from '@polaris/plugin-shell';
import { createMcpPlugin } from '@polaris/mcp';
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '@polaris/provider-anthropic';
import { createOpenAiProvider, DEFAULT_OPENAI_MODEL } from '@polaris/provider-openai';
import {
  createGroqProvider,
  createLmStudioProvider,
  createOllamaProvider,
  createOpenRouterProvider,
  createVllmProvider,
} from '@polaris/provider-openai-compat';
import type { Provider, SessionId as SessionIdT } from '@polaris/sdk';
import {
  createAgent,
  createCostTracker,
  HookId,
  loadProjectConfig,
  makeElicitFn,
  SessionId,
  YOLO_POLICY,
} from '@polaris/sdk';
import { defineCommand } from 'citty';
import pc from 'picocolors';
import { createTtyElicitation } from '@/elicit.ts';
import { formatCost, formatUsage } from '@/format.ts';

interface PickedProvider {
  provider: Provider;
  defaultModel: string;
}

/**
 * Resolve which provider to use. Explicit --provider wins; otherwise we
 * sniff the model id (gpt-* → openai, claude-* → anthropic). Default
 * is Anthropic since that's the project's first-class home today.
 */
function pickProvider(opts: { providerArg?: string; modelArg?: string }): PickedProvider {
  const explicit = opts.providerArg?.toLowerCase();
  const fromModel = opts.modelArg ? sniffProvider(opts.modelArg) : undefined;
  const choice = explicit ?? fromModel ?? 'anthropic';
  switch (choice) {
    case 'openai':
      return { provider: createOpenAiProvider(), defaultModel: DEFAULT_OPENAI_MODEL };
    case 'ollama':
      return { provider: createOllamaProvider(), defaultModel: opts.modelArg ?? 'llama3.3' };
    case 'openrouter':
      return {
        provider: createOpenRouterProvider(),
        defaultModel: opts.modelArg ?? 'openai/gpt-5.5',
      };
    case 'groq':
      return { provider: createGroqProvider(), defaultModel: opts.modelArg ?? 'llama-3.3-70b' };
    case 'lmstudio':
      return { provider: createLmStudioProvider(), defaultModel: opts.modelArg ?? 'local-model' };
    case 'vllm':
      return { provider: createVllmProvider(), defaultModel: opts.modelArg ?? 'local-model' };
    default:
      return { provider: createAnthropicProvider(), defaultModel: DEFAULT_ANTHROPIC_MODEL };
  }
}

function printYoloBanner(useColor: boolean, budget: number): void {
  const lines = [
    '╭─────────────────────────────────────────────────────────────╮',
    '│                                                             │',
    '│   ⚠  YOLO MODE ACTIVE                                       │',
    `│      auto-approve up to ${String(budget).padEnd(4)} tool calls (then halts)    │`,
    '│      hard denies (.env, .git/) still enforced               │',
    '│                                                             │',
    '╰─────────────────────────────────────────────────────────────╯',
  ];
  for (const l of lines) {
    if (useColor) process.stderr.write(`${pc.yellow(l)}\n`);
    else process.stderr.write(`${l}\n`);
  }
}

function sniffProvider(model: string): string | undefined {
  if (model.startsWith('gpt-') || model.startsWith('o1') || model.startsWith('o3')) return 'openai';
  if (model.startsWith('claude-')) return 'anthropic';
  if (model.startsWith('llama') || model.startsWith('qwen') || model.startsWith('deepseek')) {
    return 'ollama';
  }
  // Path-style ids (e.g. "openai/gpt-5.5") imply openrouter routing.
  if (model.includes('/')) return 'openrouter';
  return undefined;
}

export const runCommand = defineCommand({
  meta: {
    name: 'run',
    description: 'Run a single prompt and stream the answer.',
  },
  args: {
    prompt: {
      type: 'positional',
      description: 'The prompt to send.',
      required: false,
    },
    model: {
      type: 'string',
      alias: 'm',
      description: 'Override default model.',
    },
    session: {
      type: 'string',
      alias: 's',
      description: 'Continue an existing session.',
    },
    plain: {
      type: 'boolean',
      description: 'Force plain output (no ANSI).',
    },
    print: {
      type: 'boolean',
      alias: 'p',
      description: 'Print final answer only; suppress live tool/usage chrome.',
    },
    provider: {
      type: 'string',
      description:
        "Provider: anthropic (default), openai, ollama, openrouter, groq, lmstudio, vllm. Sniffed from --model when omitted.",
    },
    yolo: {
      type: 'boolean',
      description:
        'Auto-approve every tool call except hard denies (.env, .git/). Banner on every turn. Use only when you understand the implications.',
    },
    'yolo-budget': {
      type: 'string',
      description:
        'Max auto-approvals before YOLO halts (defends infinite loops). Default 50.',
    },
    budget: {
      type: 'string',
      description:
        'Cost budget in USD (e.g. 0.50). Warn at 80%, abort at 100%. Default: unlimited.',
    },
  },
  async run({ args }) {
    const rawPrompt: unknown = (args as { prompt?: unknown }).prompt;
    const prompt: string =
      typeof rawPrompt === 'string'
        ? rawPrompt
        : Array.isArray(rawPrompt)
          ? (rawPrompt as unknown[]).join(' ')
          : '';
    const text = prompt || (process.stdin.isTTY ? '' : await Bun.stdin.text());
    if (!text.trim()) {
      console.error(pc.red('No prompt provided. Pipe one in or pass it as an argument.'));
      process.exit(2);
    }

    const useColor = !args.plain && (process.stdout.isTTY ?? false);
    const live = !args.print && useColor;

    const { provider, defaultModel } = pickProvider({
      providerArg: typeof args.provider === 'string' ? args.provider : undefined,
      modelArg: typeof args.model === 'string' ? args.model : undefined,
    });
    const cwd = process.cwd();

    // Load .polaris/config.json so plugins receive their slice instead of
    // each one re-parsing the file. Diagnostics surface to the live UI
    // below.
    const cfg = loadProjectConfig(cwd);

    // YOLO: --yolo overrides any config policy. Hard denies still apply.
    const yolo = Boolean(args.yolo);
    const yoloBudget = yolo ? Number(args['yolo-budget'] ?? 50) : Infinity;
    const policy = yolo
      ? YOLO_POLICY
      : cfg.config.permissions;

    if (yolo) {
      printYoloBanner(useColor, yoloBudget);
    }

    await using agent = await createAgent({
      provider,
      plugins: [
        fsPlugin,
        searchPlugin,
        shellPlugin,
        createMcpPlugin({
          servers: cfg.config.mcpServers as Record<string, never>,
        }),
      ],
      cwd,
      defaultModel: args.model ?? defaultModel,
      elicit: makeElicitFn(createTtyElicitation()),
      ...(policy ? { policy } : {}),
    });

    // YOLO budget — register a tool.before hook that halts after N
    // auto-approvals. Defends Crush-class runaway loops where the model
    // keeps invoking tools indefinitely.
    if (yolo && Number.isFinite(yoloBudget)) {
      let used = 0;
      agent.hooks.register({
        id: 'cli.yolo-budget' as never,
        event: 'tool.before',
        source: 'yolo',
        priority: -1,
        handler: () => {
          if (used >= yoloBudget) {
            return {
              action: 'deny' as const,
              message: `YOLO budget exhausted (${yoloBudget}/${yoloBudget}). Re-run without --yolo or with a larger --yolo-budget to continue.`,
            };
          }
          used += 1;
          if (live) {
            process.stdout.write(
              pc.yellow(`[yolo] auto-approved (${used}/${yoloBudget})\n`),
            );
          }
          return undefined;
        },
      });
    }

    // Surface config diagnostics so misconfigured users see why something
    // didn't load.
    for (const d of cfg.diagnostics) {
      const tag = d.severity === 'error' ? pc.red('[config]') : pc.yellow('[config]');
      process.stderr.write(`${tag} ${d.section}: ${d.message}\n`);
    }

    if (live) {
      using ms = agent.bus.on('mcp.stderr', (e) => {
        process.stdout.write(pc.dim(`[mcp:${e.server}/${e.stream}] ${e.bytes}\n`));
      });
      using md = agent.bus.on('mcp.diagnostic', (d) => {
        const tag = d.severity === 'error' ? pc.red('[mcp]') : pc.yellow('[mcp]');
        process.stdout.write(`${tag} ${d.server}: ${d.message}\n`);
      });
      void ms;
      void md;
    }

    const sessionId: SessionIdT | undefined = args.session
      ? SessionId(String(args.session))
      : undefined;

    // Look up pricing + context window for the live meter.
    const modelId = args.model ?? defaultModel;
    const modelInfo = (await provider.models()).find((m) => m.id === modelId);
    const budgetUsd = args.budget !== undefined ? Number(args.budget) : undefined;
    const budgetMicroUsd = budgetUsd !== undefined && budgetUsd > 0 ? Math.round(budgetUsd * 1_000_000) : undefined;
    const budgetCtrl = new AbortController();

    using meter = createCostTracker(agent.bus, {
      ...(modelInfo ? { contextWindow: modelInfo.contextWindow } : {}),
      ...(budgetMicroUsd !== undefined ? { budgetMicroUsd } : {}),
      onBudgetWarn: (s) => {
        if (live) {
          process.stderr.write(
            pc.yellow(
              `\n[budget] ${formatCost(s.costMicroUsd)} of ${formatCost(s.budgetMicroUsd)} (${Math.round(s.fraction * 100)}%) — slowing down\n`,
            ),
          );
        }
      },
      onBudgetExceeded: (s) => {
        process.stderr.write(
          pc.red(
            `\n[budget] EXCEEDED: ${formatCost(s.costMicroUsd)} of ${formatCost(s.budgetMicroUsd)} cap. Aborting.\n`,
          ),
        );
        budgetCtrl.abort();
      },
    });

    if (live) {
      // Subscribe to stream events for incremental UI.
      using s1 = agent.bus.on('stream.event', (e) => {
        const ev = e.event;
        if (ev.type === 'text-delta') process.stdout.write(ev.text);
        else if (ev.type === 'thinking-delta') {
          process.stdout.write(pc.dim(ev.text));
        } else if (ev.type === 'tool-call-start') {
          process.stdout.write(pc.cyan(`\n[tool ${ev.name}]\n`));
        }
      });
      using s2 = agent.bus.on('tool.after', (e) => {
        process.stdout.write(
          pc.dim(`  ${e.tool} ok (${e.durationMs.toFixed(0)}ms) ${meterLine(meter)}\n`),
        );
      });
      using s3 = agent.bus.on('tool.error', (e) => {
        process.stdout.write(pc.red(`  ${e.tool} error: ${e.error.message}\n`));
      });
      void s1;
      void s2;
      void s3;

      // Header at start of turn — names the model + budget so users see
      // what they're spending on before the response streams.
      const header = formatHeader({
        model: modelId,
        budgetMicroUsd,
        contextWindow: modelInfo?.contextWindow,
      });
      process.stdout.write(`${pc.dim(header)}\n`);
    }

    const userSignal = AbortSignal.timeout(10 * 60 * 1000);
    const combined = AbortSignal.any([userSignal, budgetCtrl.signal]);
    const result = await agent.run({
      text,
      sessionId,
      model: args.model,
      signal: combined,
    });

    if (!live) {
      process.stdout.write(result.text);
    }
    process.stdout.write('\n');

    if (live) {
      const usage = formatUsage(result.usage);
      const cost = formatCost(result.costMicroUsd);
      const ctx =
        modelInfo
          ? ` · ${Math.round((result.usage.inputTokens + result.usage.cacheReadInputTokens) / modelInfo.contextWindow * 100)}% ctx`
          : '';
      console.log(
        pc.dim(
          `\n— ${usage} · ${cost}${ctx} · ${result.toolCalls.length} tool calls · session ${result.sessionId.slice(0, 8)} —`,
        ),
      );
    }
  },
});

function formatHeader(opts: {
  model: string;
  budgetMicroUsd: number | undefined;
  contextWindow: number | undefined;
}): string {
  const parts: string[] = [`polaris · ${opts.model}`];
  if (opts.contextWindow) {
    parts.push(`${(opts.contextWindow / 1000).toFixed(0)}k ctx`);
  }
  if (opts.budgetMicroUsd !== undefined) {
    parts.push(`budget ${formatCost(opts.budgetMicroUsd)}`);
  }
  return parts.join(' · ');
}

/**
 * One-line live meter rendered after each tool boundary. Compact so it
 * doesn't dominate the streaming output.
 */
function meterLine(meter: { usage: import('@polaris/sdk').Usage; costMicroUsd: number; contextPct: number }): string {
  const u = meter.usage;
  const tokens = `${formatNum(u.inputTokens)} in/${formatNum(u.outputTokens)} out`;
  const cost = formatCost(meter.costMicroUsd);
  const ctx = meter.contextPct > 0 ? ` · ${Math.round(meter.contextPct * 100)}% ctx` : '';
  return pc.dim(`· ${cost} · ${tokens}${ctx}`);
}

function formatNum(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}
