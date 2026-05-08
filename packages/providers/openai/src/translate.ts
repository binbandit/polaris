import type { Message, ContentPart, SystemPrompt, ToolDef } from '@polaris/core';
import { canonicalizeToolSchema } from '@polaris/core';

/**
 * Translate Polaris messages to the Responses API `input` shape.
 *
 * The Responses API accepts a heterogeneous array of input items:
 *   - `EasyInputMessage` for plain text or text+image messages
 *   - `function_call` items for assistant tool calls
 *   - `function_call_output` items for tool results
 *
 * We expand each Polaris message into one or more items in arrival order,
 * preserving the exact interleaving of text and tool-use the model emitted
 * (Anthropic style) — even though OpenAI prefers clean separation, the
 * model handles either fine.
 */
export interface OpenAiRequest {
  readonly instructions: string | undefined;
  readonly input: ReadonlyArray<OpenAiInputItem>;
  readonly tools: ReadonlyArray<OpenAiTool> | undefined;
  /**
   * Forward map sanitized → original Polaris tool name. The stream
   * translator consumes this so a function_call coming back from OpenAI
   * (which echoes the sanitized name) resolves to the registry entry the
   * agent loop expects (`fs.read`, not `fs_read`).
   */
  readonly dotMap: ReadonlyMap<string, string>;
}

/**
 * OpenAI's tool-name regex is `^[a-zA-Z0-9_-]+$` — no dots. Polaris uses
 * dotted names (`fs.read`, `bash.run`), so we round-trip them through
 * `__DOT__` (a sentinel that's safe under the regex AND vanishingly
 * unlikely to clash with a literal name).
 */
const NAME_SENTINEL = '__DOT__';

export function sanitizeToolName(name: string): string {
  return name.includes('.') ? name.split('.').join(NAME_SENTINEL) : name;
}

export function unsanitizeToolName(name: string): string {
  return name.includes(NAME_SENTINEL) ? name.split(NAME_SENTINEL).join('.') : name;
}

export type OpenAiInputItem = OpenAiMessageItem | OpenAiFunctionCall | OpenAiFunctionCallOutput;

export interface OpenAiMessageItem {
  readonly type?: 'message';
  readonly role: 'user' | 'assistant' | 'system';
  readonly content: string | ReadonlyArray<OpenAiContentPart>;
}

export type OpenAiContentPart =
  | { readonly type: 'input_text'; readonly text: string }
  | { readonly type: 'output_text'; readonly text: string }
  | {
      readonly type: 'input_image';
      readonly image_url: string;
      readonly detail?: 'low' | 'high' | 'auto';
    };

export interface OpenAiFunctionCall {
  readonly type: 'function_call';
  readonly call_id: string;
  readonly name: string;
  readonly arguments: string;
}

export interface OpenAiFunctionCallOutput {
  readonly type: 'function_call_output';
  readonly call_id: string;
  readonly output: string;
}

export interface OpenAiTool {
  readonly type: 'function';
  readonly name: string;
  readonly description?: string;
  readonly parameters: Record<string, unknown>;
  readonly strict?: boolean;
}

export function translateRequest(opts: {
  system?: SystemPrompt;
  messages: readonly Message[];
  tools?: readonly ToolDef[];
}): OpenAiRequest {
  const input: OpenAiInputItem[] = [];
  for (const m of opts.messages) {
    if (m.role === 'user') translateUser(m, input);
    else translateAssistant(m, input);
  }
  // Build the sanitized tool list AND the reverse map in one pass.
  const dotMap = new Map<string, string>();
  const tools: OpenAiTool[] | undefined = opts.tools?.map((t) => {
    const safeName = sanitizeToolName(t.name);
    if (safeName !== t.name) dotMap.set(safeName, t.name);
    return {
      type: 'function' as const,
      name: safeName,
      description: t.description,
      parameters: canonicalizeToolSchema(t.inputSchema),
    };
  });
  return {
    instructions: opts.system?.text,
    input,
    tools,
    dotMap,
  };
}

function translateUser(m: { content: string | ReadonlyArray<ContentPart> }, out: OpenAiInputItem[]): void {
  if (typeof m.content === 'string') {
    out.push({ role: 'user', content: m.content });
    return;
  }
  // Tool-result parts become function_call_output items; everything else is
  // packed into a single message item to preserve order.
  const messageParts: OpenAiContentPart[] = [];
  for (const p of m.content) {
    if (p.type === 'tool-result') {
      // Flush any pending message parts first so order is preserved.
      if (messageParts.length > 0) {
        out.push({ role: 'user', content: [...messageParts] });
        messageParts.length = 0;
      }
      out.push({
        type: 'function_call_output',
        call_id: p.toolCallId,
        output: stringifyToolResultOutput(p.output),
      });
    } else if (p.type === 'text') {
      messageParts.push({ type: 'input_text', text: p.text });
    } else if (p.type === 'image') {
      // Responses API accepts data URLs as `image_url`.
      const url =
        p.source.kind === 'url'
          ? p.source.url
          : `data:${p.mediaType};base64,${p.source.data}`;
      messageParts.push({ type: 'input_image', image_url: url });
    }
  }
  if (messageParts.length > 0) {
    out.push({ role: 'user', content: messageParts });
  }
}

function translateAssistant(
  m: { content: ReadonlyArray<ContentPart> },
  out: OpenAiInputItem[],
): void {
  const messageParts: OpenAiContentPart[] = [];
  for (const p of m.content) {
    if (p.type === 'tool-use') {
      if (messageParts.length > 0) {
        out.push({ role: 'assistant', content: [...messageParts] });
        messageParts.length = 0;
      }
      out.push({
        type: 'function_call',
        call_id: p.id,
        // History items must use the same sanitized name we sent on the
        // tools list — OpenAI validates `function_call.name` the same way.
        name: sanitizeToolName(p.name),
        arguments: typeof p.input === 'string' ? p.input : JSON.stringify(p.input ?? {}),
      });
    } else if (p.type === 'text') {
      messageParts.push({ type: 'output_text', text: p.text });
    } else if (p.type === 'thinking') {
      // Thinking blocks aren't preserved across requests for OpenAI — they
      // live entirely in the response. Skip on input.
    }
  }
  if (messageParts.length > 0) {
    out.push({ role: 'assistant', content: messageParts });
  }
}

function stringifyToolResultOutput(output: import('@polaris/core').ToolResultOutput): string {
  if (typeof output === 'string') return output;
  // ContentPart array — concatenate text parts; images don't survive into
  // function_call_output (the Responses API doesn't accept them there).
  const texts: string[] = [];
  for (const p of output) {
    if (p.type === 'text') texts.push(p.text);
  }
  return texts.join('');
}

import type { StopReason, StreamRequest } from '@polaris/core';

export function translateStopReason(reason: string | null | undefined): StopReason {
  switch (reason) {
    case 'completed':
    case 'stop':
      return 'end-turn';
    case 'incomplete':
    case 'max_output_tokens':
      return 'max-tokens';
    case 'failed':
    case 'error':
      return 'error';
    default:
      return 'end-turn';
  }
}

export function translateToolChoice(c: NonNullable<StreamRequest['toolChoice']>): unknown {
  switch (c.type) {
    case 'auto':
      return 'auto';
    case 'required':
      return 'required';
    case 'none':
      return 'none';
    case 'tool':
      return { type: 'function', name: c.name };
  }
}
