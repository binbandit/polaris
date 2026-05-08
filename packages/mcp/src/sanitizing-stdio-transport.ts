import type { Subprocess } from 'bun';
import type { Transport, TransportSendOptions } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import type { SpuriousOutput } from './types.ts';

/**
 * Sanitizing stdio transport — the headline reliability fix.
 *
 * MCP stdio transports require stdout to carry only newline-delimited
 * JSON-RPC frames. In practice, ~38% of MCP server failures come from
 * stray prints corrupting the stream — banners, dependency log lines,
 * accidental console.log, you name it (Digital Applied 100-server
 * stress study, 2026). Standard SDK transports treat any unparseable
 * line as a fatal protocol error and produce error code -32000 with
 * no diagnostic hint at all.
 *
 * This transport:
 *   - Spawns the child via Bun.spawn
 *   - Reads stdout line-by-line, separates JSON-RPC frames from spurious
 *     bytes, surfaces the latter via `onSpurious` instead of swallowing
 *     them or killing the connection
 *   - Captures stderr into the same callback channel (separately tagged)
 *   - Buffers partial lines across chunk boundaries
 *   - Writes outgoing messages as JSON.stringify + '\n' to stdin
 *
 * The custom Transport plugs into the SDK's `Client` unchanged.
 */
export interface SanitizingStdioOptions {
  readonly serverId: string;
  readonly command: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  /** Surface non-JSON-RPC bytes from either stream. Don't ignore in production. */
  readonly onSpurious?: (event: SpuriousOutput) => void;
}

export class SanitizingStdioTransport implements Transport {
  readonly sessionId?: string = undefined;
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  #opts: SanitizingStdioOptions;
  #proc: Subprocess<'pipe', 'pipe', 'pipe'> | null = null;
  #stdoutBuf = '';
  #stderrBuf = '';
  #closed = false;

  constructor(opts: SanitizingStdioOptions) {
    this.#opts = opts;
  }

  async start(): Promise<void> {
    if (this.#proc) throw new Error('SanitizingStdioTransport already started');
    const proc = Bun.spawn({
      cmd: [this.#opts.command, ...(this.#opts.args ?? [])],
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, ...(this.#opts.env ?? {}) },
      cwd: this.#opts.cwd,
    });
    this.#proc = proc;

    // Pump streams concurrently. Each pump survives a flake on the other.
    void this.#pumpStdout();
    void this.#pumpStderr();
    void this.#watchExit();
  }

  async send(message: JSONRPCMessage, _options?: TransportSendOptions): Promise<void> {
    if (this.#closed) throw new Error('transport closed');
    const proc = this.#proc;
    if (!proc) throw new Error('transport not started');
    const line = `${JSON.stringify(message)}\n`;
    proc.stdin.write(line);
    proc.stdin.flush();
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    try {
      this.#proc?.stdin.end();
    } catch {
      // ignore — child may have exited
    }
    try {
      this.#proc?.kill();
    } catch {
      // ignore
    }
    this.onclose?.();
  }

  async #pumpStdout(): Promise<void> {
    const proc = this.#proc;
    if (!proc) return;
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    try {
      while (!this.#closed) {
        const { done, value } = await reader.read();
        if (done) break;
        this.#stdoutBuf += decoder.decode(value, { stream: true });
        this.#drainStdoutBuf();
      }
      // Final flush on EOF in case the buffer ends without newline.
      this.#stdoutBuf += decoder.decode();
      this.#drainStdoutBuf({ final: true });
    } catch (err) {
      this.onerror?.(err as Error);
    }
  }

  async #pumpStderr(): Promise<void> {
    const proc = this.#proc;
    if (!proc) return;
    const reader = proc.stderr.getReader();
    const decoder = new TextDecoder();
    try {
      while (!this.#closed) {
        const { done, value } = await reader.read();
        if (done) break;
        this.#stderrBuf += decoder.decode(value, { stream: true });
        // stderr is intentionally line-buffered for the spurious surface, but
        // every line is "spurious" by definition (MCP servers should write
        // logs to stderr — that's correct, we just need to surface them so
        // the host can show them in the diagnostics panel).
        let nl = this.#stderrBuf.indexOf('\n');
        while (nl !== -1) {
          const line = this.#stderrBuf.slice(0, nl);
          this.#stderrBuf = this.#stderrBuf.slice(nl + 1);
          if (line.length > 0) {
            this.#opts.onSpurious?.({
              server: this.#opts.serverId,
              stream: 'stderr',
              bytes: line,
              at: Date.now(),
            });
          }
          nl = this.#stderrBuf.indexOf('\n');
        }
      }
    } catch {
      // stderr pump errors are non-fatal.
    }
  }

  async #watchExit(): Promise<void> {
    const proc = this.#proc;
    if (!proc) return;
    const code = await proc.exited;
    if (this.#closed) return;
    this.#closed = true;
    if (code !== 0) {
      this.onerror?.(new Error(`MCP server '${this.#opts.serverId}' exited with code ${code}`));
    }
    this.onclose?.();
  }

  #drainStdoutBuf(opts?: { final?: boolean }): void {
    let nl = this.#stdoutBuf.indexOf('\n');
    while (nl !== -1) {
      const line = this.#stdoutBuf.slice(0, nl);
      this.#stdoutBuf = this.#stdoutBuf.slice(nl + 1);
      this.#processLine(line);
      nl = this.#stdoutBuf.indexOf('\n');
    }
    if (opts?.final && this.#stdoutBuf.length > 0) {
      this.#processLine(this.#stdoutBuf);
      this.#stdoutBuf = '';
    }
  }

  #processLine(raw: string): void {
    const line = raw.replace(/\r$/, '');
    if (line.length === 0) return;
    // Quick rejection: JSON-RPC must start with '{' (or '[' for batches).
    const first = line[0];
    if (first !== '{' && first !== '[') {
      this.#opts.onSpurious?.({
        server: this.#opts.serverId,
        stream: 'stdout',
        bytes: line,
        at: Date.now(),
      });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      this.#opts.onSpurious?.({
        server: this.#opts.serverId,
        stream: 'stdout',
        bytes: line,
        at: Date.now(),
      });
      return;
    }
    if (!isJsonRpc(parsed)) {
      this.#opts.onSpurious?.({
        server: this.#opts.serverId,
        stream: 'stdout',
        bytes: line,
        at: Date.now(),
      });
      return;
    }
    try {
      this.onmessage?.(parsed as JSONRPCMessage);
    } catch (err) {
      this.onerror?.(err as Error);
    }
  }
}

function isJsonRpc(v: unknown): boolean {
  if (Array.isArray(v)) return v.every(isJsonRpc);
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return o.jsonrpc === '2.0';
}
