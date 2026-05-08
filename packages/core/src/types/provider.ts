import type { CacheControl, Message, SystemPrompt } from './content.ts';
import type { NormalizedEvent } from './events.ts';
import type { JSONSchema, ToolChoice, ToolDef } from './tool.ts';
import type { ModelPricing } from './usage.ts';

/**
 * What a provider can do. Used to gate features and to choose sensible
 * fallbacks when a model lacks a capability.
 */
export interface ProviderCapabilities {
  readonly toolUse: boolean;
  readonly parallelTools: boolean;
  /** Streams partial tool-call JSON before completion. */
  readonly partialToolStreaming: boolean;
  /** What kind of reasoning controls the provider exposes. */
  readonly reasoning: ReasoningSupport;
  /** Caching strategy — Anthropic uses explicit breakpoints; some are automatic. */
  readonly caching: 'none' | 'automatic' | 'explicit';
  readonly computerUse: boolean;
  readonly visionInput: boolean;
  readonly audioInput: boolean;
  /** Default JSON Schema dialect the provider accepts. */
  readonly schemaDialect: 'json-schema-2020-12' | 'openapi-3.0-subset';
}

export type ReasoningSupport =
  | { readonly kind: 'none' }
  | { readonly kind: 'effort'; readonly levels: readonly string[] }
  | { readonly kind: 'budget'; readonly maxTokens: number }
  | { readonly kind: 'thinking-blocks' };

export interface ModelInfo {
  readonly id: string;
  readonly displayName: string;
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly pricing: ModelPricing;
  readonly capabilities: Partial<ProviderCapabilities>;
  readonly knowledgeCutoff?: string;
  readonly deprecated?: boolean;
}

/**
 * The single contract every provider implements. Stays small on purpose —
 * provider-specific knobs live behind `providerOptions`, which we type per
 * provider via module augmentation.
 */
export interface Provider {
  readonly id: string;
  readonly capabilities: ProviderCapabilities;
  models(): Promise<readonly ModelInfo[]>;
  stream(req: StreamRequest, signal?: AbortSignal): AsyncIterable<NormalizedEvent>;
  /**
   * Optional — providers that expose a counting endpoint implement this.
   * Falls back to estimation if absent.
   */
  countTokens?(messages: readonly Message[], system?: SystemPrompt): Promise<number>;
}

export interface StreamRequest {
  readonly model: string;
  readonly messages: readonly Message[];
  readonly system?: SystemPrompt;
  readonly tools?: readonly ToolDef[];
  readonly toolChoice?: ToolChoice;
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly topP?: number;
  readonly stopSequences?: readonly string[];
  readonly reasoning?: ReasoningConfig;
  readonly responseFormat?: ResponseFormat;
  readonly cacheControl?: CacheControl;
  /**
   * Provider-specific knobs. Typed per-provider via declaration merging on
   * `ProviderOptions` (see each provider package).
   */
  readonly providerOptions?: ProviderOptions;
}

/** Augmented per-provider via declaration merging. */
export interface ProviderOptions {
  // Each provider package adds its own keys here.
  readonly [provider: string]: unknown;
}

export type ReasoningConfig =
  | { readonly kind: 'effort'; readonly level: string }
  | { readonly kind: 'budget'; readonly maxTokens: number }
  | { readonly kind: 'enabled' };

export type ResponseFormat =
  | { readonly type: 'text' }
  | { readonly type: 'json' }
  | { readonly type: 'json-schema'; readonly schema: JSONSchema; readonly strict?: boolean };
