// Re-export the shared types plugin authors need from core, so plugin
// packages don't have to depend on @polaris/core directly.
export type {
  Capability,
  ContentPart,
  HookEvent,
  HookHandler,
  HookPayload,
  HookResult,
  JSONSchema,
  Message,
  ModelInfo,
  PluginHost,
  Provider,
  ProviderCapabilities,
  StreamRequest,
  ToolContext,
  ToolDef,
  ToolEvent,
  ToolResultOutput,
} from '@polaris/core';
export * from './define-plugin.ts';
export * from './define-tool.ts';
export * from './manifest.ts';
