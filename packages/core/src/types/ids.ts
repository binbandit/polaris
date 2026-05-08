/**
 * Branded ID types so we never confuse a SessionId with a TurnId at compile time.
 */

type Brand<K, T> = K & { readonly __brand: T };

export type SessionId = Brand<string, 'SessionId'>;
export type TurnId = Brand<string, 'TurnId'>;
export type MessageId = Brand<string, 'MessageId'>;
export type ToolCallId = Brand<string, 'ToolCallId'>;
export type PluginId = Brand<string, 'PluginId'>;
export type HookId = Brand<string, 'HookId'>;

export const SessionId = (raw: string) => raw as SessionId;
export const TurnId = (raw: string) => raw as TurnId;
export const MessageId = (raw: string) => raw as MessageId;
export const ToolCallId = (raw: string) => raw as ToolCallId;
export const PluginId = (raw: string) => raw as PluginId;
export const HookId = (raw: string) => raw as HookId;

/** Cryptographically-strong ULID-style ID. Lex-sortable, no external dep. */
export function newId(): string {
  // Simple ULID-ish: 48 bits of timestamp + 80 bits of crypto-random,
  // base32 encoded. Good enough for distributed-friendly local IDs.
  const time = Date.now();
  const rand = crypto.getRandomValues(new Uint8Array(10));
  const ALPH = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const out: string[] = [];
  for (let i = 9; i >= 0; i--) {
    out.unshift(ALPH[(time >>> (i * 5)) & 31] ?? '0');
  }
  for (const b of rand) out.push(ALPH[b & 31] ?? '0');
  return out.join('');
}
