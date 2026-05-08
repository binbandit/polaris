import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SessionId, TurnId } from '../types/ids.ts';
import { SessionId as mkSessionId, TurnId as mkTurnId, newId } from '../types/ids.ts';
import type { Session, SessionState, Turn } from '../types/session.ts';
import type { Usage } from '../types/usage.ts';
import { ZERO_USAGE } from '../types/usage.ts';

/**
 * SQLite-backed session store. One database file per workspace
 * (`<cwd>/.polaris/sessions.sqlite`), or in-memory for tests.
 *
 * Schema is intentionally simple: append-only event log + materialized turn
 * rows. Turn rows are read-mostly; the event log is the source of truth.
 *
 * The full graph (parent pointers per Turn) is encoded in `turns.parent_id`
 * — fork = insert a new row with the same parent as an existing row.
 */
export interface SessionStore extends AsyncDisposable {
  createSession(opts: { title?: string; cwd: string; parent?: SessionId }): Session;
  getSession(id: SessionId): Session | null;
  updateSessionState(id: SessionId, state: SessionState): void;
  setHead(id: SessionId, turnId: TurnId): void;
  appendUsage(id: SessionId, usage: Usage): void;
  listSessions(opts?: { limit?: number; state?: SessionState }): readonly Session[];

  createTurn(opts: {
    sessionId: SessionId;
    parent: TurnId | null;
    request: unknown;
    model: string;
    providerId: string;
  }): Turn;
  finishTurn(
    id: TurnId,
    opts: {
      state: Turn['state'];
      stopReason: Turn['stopReason'];
      usage: Usage;
      messages: Turn['messages'];
      toolCalls: Turn['toolCalls'];
    },
  ): void;
  getTurn(id: TurnId): Turn | null;
  listTurns(sessionId: SessionId): readonly Turn[];

  /** Append an arbitrary event to the session log — used by the agent loop. */
  appendEvent(sessionId: SessionId, turnId: TurnId | null, event: unknown): void;
}

export interface SessionStoreOptions {
  readonly path: string | ':memory:';
}

export function createSessionStore(opts: SessionStoreOptions): SessionStore {
  if (opts.path !== ':memory:') {
    try {
      mkdirSync(dirname(opts.path), { recursive: true });
    } catch {
      // best-effort; the Database constructor will fail with a clearer error.
    }
  }
  const db = new Database(opts.path, { create: true, strict: true });
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  migrate(db);

  const stmt = {
    insertSession: db.prepare<
      unknown,
      [string, string, number, number, string, string, string | null, string | null, string]
    >(
      `INSERT INTO sessions (id, title, created_at, updated_at, state, cwd, parent_id, head_turn_id, cumulative_usage)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    getSession: db.prepare<SessionRow, [string]>('SELECT * FROM sessions WHERE id = ?'),
    updateSessionState: db.prepare<unknown, [string, number, string]>(
      'UPDATE sessions SET state = ?, updated_at = ? WHERE id = ?',
    ),
    setHead: db.prepare<unknown, [string, number, string]>(
      'UPDATE sessions SET head_turn_id = ?, updated_at = ? WHERE id = ?',
    ),
    appendUsage: db.prepare<unknown, [string, number, string]>(
      'UPDATE sessions SET cumulative_usage = ?, updated_at = ? WHERE id = ?',
    ),
    listSessions: db.prepare<SessionRow, []>(
      'SELECT * FROM sessions ORDER BY updated_at DESC LIMIT 100',
    ),

    insertTurn: db.prepare<
      unknown,
      [string, string, string | null, number, string, string, string, string]
    >(
      `INSERT INTO turns (id, session_id, parent_id, created_at, state, model, provider_id, request_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    finishTurn: db.prepare<
      unknown,
      [string, string | null, string, string, string, number, string]
    >(
      `UPDATE turns SET state = ?, stop_reason = ?, usage_json = ?, messages_json = ?, tool_calls_json = ?, ended_at = ? WHERE id = ?`,
    ),
    getTurn: db.prepare<TurnRow, [string]>('SELECT * FROM turns WHERE id = ?'),
    listTurns: db.prepare<TurnRow, [string]>(
      'SELECT * FROM turns WHERE session_id = ? ORDER BY created_at ASC',
    ),

    appendEvent: db.prepare<unknown, [string, string | null, number, string]>(
      'INSERT INTO events (session_id, turn_id, ts, payload_json) VALUES (?, ?, ?, ?)',
    ),
  };

  return {
    createSession(opts) {
      const id = mkSessionId(newId());
      const now = Date.now();
      const session: Session = {
        id,
        title: opts.title ?? 'untitled',
        createdAt: now,
        updatedAt: now,
        state: 'active',
        cwd: opts.cwd,
        parent: opts.parent ?? null,
        headTurnId: null,
        cumulativeUsage: ZERO_USAGE,
      };
      stmt.insertSession.run(
        session.id,
        session.title,
        session.createdAt,
        session.updatedAt,
        session.state,
        session.cwd,
        session.parent,
        session.headTurnId,
        JSON.stringify(session.cumulativeUsage),
      );
      return session;
    },
    getSession(id) {
      const row = stmt.getSession.get(id);
      return row ? rowToSession(row) : null;
    },
    updateSessionState(id, state) {
      stmt.updateSessionState.run(state, Date.now(), id);
    },
    setHead(id, turnId) {
      stmt.setHead.run(turnId, Date.now(), id);
    },
    appendUsage(id, usage) {
      const cur = this.getSession(id);
      if (!cur) return;
      const next: Usage = {
        inputTokens: cur.cumulativeUsage.inputTokens + usage.inputTokens,
        outputTokens: cur.cumulativeUsage.outputTokens + usage.outputTokens,
        cacheReadInputTokens: cur.cumulativeUsage.cacheReadInputTokens + usage.cacheReadInputTokens,
        cacheWriteInputTokens:
          cur.cumulativeUsage.cacheWriteInputTokens + usage.cacheWriteInputTokens,
        reasoningTokens: cur.cumulativeUsage.reasoningTokens + usage.reasoningTokens,
        totalTokens: cur.cumulativeUsage.totalTokens + usage.totalTokens,
      };
      stmt.appendUsage.run(JSON.stringify(next), Date.now(), id);
    },
    listSessions() {
      return stmt.listSessions.all().map(rowToSession);
    },
    createTurn(opts) {
      const id = mkTurnId(newId());
      const now = Date.now();
      stmt.insertTurn.run(
        id,
        opts.sessionId,
        opts.parent,
        now,
        'pending',
        opts.model,
        opts.providerId,
        JSON.stringify(opts.request),
      );
      return {
        id,
        sessionId: opts.sessionId,
        parent: opts.parent,
        createdAt: now,
        endedAt: null,
        state: 'pending',
        request: opts.request as Turn['request'],
        messages: [],
        toolCalls: [],
        system: null,
        model: opts.model,
        providerId: opts.providerId,
        stopReason: null,
        usage: ZERO_USAGE,
      };
    },
    finishTurn(id, opts) {
      stmt.finishTurn.run(
        opts.state,
        opts.stopReason,
        JSON.stringify(opts.usage),
        JSON.stringify(opts.messages),
        JSON.stringify(opts.toolCalls),
        Date.now(),
        id,
      );
    },
    getTurn(id) {
      const row = stmt.getTurn.get(id);
      return row ? rowToTurn(row) : null;
    },
    listTurns(sessionId) {
      return stmt.listTurns.all(sessionId).map(rowToTurn);
    },
    appendEvent(sessionId, turnId, event) {
      stmt.appendEvent.run(sessionId, turnId, Date.now(), JSON.stringify(event));
    },
    async [Symbol.asyncDispose]() {
      db.close(false);
    },
  };
}

interface SessionRow {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  state: SessionState;
  cwd: string;
  parent_id: string | null;
  head_turn_id: string | null;
  cumulative_usage: string;
}

interface TurnRow {
  id: string;
  session_id: string;
  parent_id: string | null;
  created_at: number;
  ended_at: number | null;
  state: Turn['state'];
  model: string;
  provider_id: string;
  request_json: string;
  messages_json: string | null;
  tool_calls_json: string | null;
  usage_json: string | null;
  stop_reason: Turn['stopReason'];
}

function rowToSession(row: SessionRow): Session {
  return {
    id: mkSessionId(row.id),
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    state: row.state,
    cwd: row.cwd,
    parent: row.parent_id ? mkSessionId(row.parent_id) : null,
    headTurnId: row.head_turn_id ? mkTurnId(row.head_turn_id) : null,
    cumulativeUsage: JSON.parse(row.cumulative_usage) as Usage,
  };
}

function rowToTurn(row: TurnRow): Turn {
  return {
    id: mkTurnId(row.id),
    sessionId: mkSessionId(row.session_id),
    parent: row.parent_id ? mkTurnId(row.parent_id) : null,
    createdAt: row.created_at,
    endedAt: row.ended_at,
    state: row.state,
    request: JSON.parse(row.request_json) as Turn['request'],
    messages: row.messages_json ? (JSON.parse(row.messages_json) as Turn['messages']) : [],
    toolCalls: row.tool_calls_json ? (JSON.parse(row.tool_calls_json) as Turn['toolCalls']) : [],
    system: null,
    model: row.model,
    providerId: row.provider_id,
    stopReason: row.stop_reason,
    usage: row.usage_json ? (JSON.parse(row.usage_json) as Usage) : ZERO_USAGE,
  };
}

function migrate(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      state TEXT NOT NULL,
      cwd TEXT NOT NULL,
      parent_id TEXT,
      head_turn_id TEXT,
      cumulative_usage TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_updated ON sessions(updated_at DESC);

    CREATE TABLE IF NOT EXISTS turns (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      parent_id TEXT,
      created_at INTEGER NOT NULL,
      ended_at INTEGER,
      state TEXT NOT NULL,
      model TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      request_json TEXT NOT NULL,
      messages_json TEXT,
      tool_calls_json TEXT,
      usage_json TEXT,
      stop_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS turns_session ON turns(session_id, created_at);
    CREATE INDEX IF NOT EXISTS turns_parent ON turns(parent_id);

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      turn_id TEXT,
      ts INTEGER NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_session_ts ON events(session_id, ts);
  `);
}
