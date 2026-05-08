# Polaris

A CLI agent harness that's actually good — built in Bun + TypeScript, multi-provider, plugin-native, calm-by-default.

## Why

Existing harnesses get you 80% of the way there and then frustrate you forever:
opaque costs, double-compaction races, silent MCP failures, plugin authoring that
takes a weekend, animated TUIs that flicker and break copy-paste. Polaris is the
distillation of what every harness gets right and a refusal to ship what they get
wrong.

## Status

Early. The architecture is locked, the plumbing is being laid. Don't depend on
APIs yet.

## Workspace layout

```
packages/
  core/             engine — agent loop, tool runtime, session graph, perms, hooks
  sdk/              public programmatic API
  server/           HTTP + SSE daemon (one daemon, many surfaces)
  cli/              `polaris` binary; TUI + headless --print
  tui/              shared @opentui/react components
  plugin-api/       definePlugin, host contract types
  plugin-testkit/   mockable host + subprocess fixture runner for plugin authors
  mcp/              MCP client/server with stdio sanitizing proxy
  repo-map/         tree-sitter + PageRank context builder
  providers/
    anthropic/      Anthropic SDK adapter (Opus 4.7, prompt caching, fine-grained streaming)
    openai/         OpenAI Responses API adapter (GPT-5.5)
    google/         @google/genai adapter (Gemini)
    openai-compat/  OpenRouter, Groq, Ollama, LM Studio, vLLM
  create/           `polaris init plugin|skill|provider` scaffolders
plugins-builtin/    first-party plugins, written through the public plugin API
  fs/  shell/  git/  search/  todos/
```

## Design tenets

1. **Provider features are not flattened.** Direct provider SDKs; we own the
   normalization so prompt caching, interleaved thinking, computer use, and
   partial-tool-streaming survive.
2. **Sessions are a graph, not a log.** Fork any turn, replay, compare.
3. **Plugins are the API we eat ourselves.** The built-in tools are plugins.
4. **Calm UX by default.** No flicker, no scroll-jump, copy-paste-friendly,
   `--plain` mode for tmux/CI/screen-readers.
5. **Live cost & budget chrome.** Tokens and dollars on every turn, every time.
6. **Sandboxed by default.** Capability-scoped permissions; prompt-injection
   scanning at the input layer.
7. **Stdio is a footgun, so we wrap it.** The MCP host strips and surfaces
   non-JSON-RPC bytes instead of swallowing them silently.
8. **Privacy-by-default.** Local models stay local. No phone-home.
9. **One stable wire protocol.** OpenAPI-generated SDK; non-TS clients can plug
   in without reverse-engineering anything.
10. **Single-binary distribution.** `bun build --compile`. No Node required.

## License

MIT.
