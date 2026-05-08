/**
 * @polaris/sdk — embed the Polaris engine in your own app.
 *
 * Re-exports the public surface of @polaris/core and @polaris/plugin-api,
 * plus the Agent façade.
 */

export type {
  Capability,
  ContentPart,
  ElicitationTransport,
  ElicitFn,
  ElicitRequest,
  ElicitResponse,
  EngineEventMap,
  EventBus,
  HookEvent,
  HookHandler,
  JSONSchema,
  Message,
  ModelInfo,
  NormalizedEvent,
  PermissionPolicy,
  PermissionRule,
  Provider,
  ProviderCapabilities,
  ProviderOptions,
  Skill,
  SkillRegistry,
  Session,
  SessionState,
  StopReason,
  StreamRequest,
  SystemPrompt,
  ToolChoice,
  ToolContext,
  ToolDef,
  ToolEvent,
  Turn,
  TurnMessage,
  TurnState,
  TurnToolCall,
  Usage,
} from '@polaris/core';
export {
  COMPACTION_MARKER,
  compactSession,
  composeSystemPrompt,
  configToEngineOptions,
  createSkillRegistry,
  listTurnsSinceCompaction,
  loadConfigFile,
  loadProjectConfig,
  loadSkillsDir,
  mergeConfigs,
  parseConfig,
  parseSkillFile,
  selectActiveSkills,
} from '@polaris/core';
export type {
  CompactDeps,
  CompactionResult,
  CompactSessionOptions,
  ConfigDefaults,
  ConfigDiagnostic,
  HookConfigEntry,
  HookEventName,
  ParsedConfig,
  PolarisConfig,
} from '@polaris/core';
// SessionId/TurnId/etc. are dual-typed (a branded type AND a runtime factory).
// Re-export without `type` so both forms come through.
export {
  addUsage,
  computeCostMicroUsd,
  DEFAULT_POLICY,
  denyAllElicitation,
  makeElicitFn,
  mergePolicies,
  MessageId,
  newId,
  PermissionDenied,
  PolarisError,
  ProviderError,
  SessionId,
  ToolCallId,
  ToolError,
  TurnId,
  ZERO_USAGE,
} from '@polaris/core';
export type { ActivationTriggers, PluginDefinition, PluginManifest } from '@polaris/plugin-api';
export { definePlugin, defineTool } from '@polaris/plugin-api';
export * from './agent.ts';
