import { STATE } from '../words';
// The turn queue, on the same agentbus API as everything else: one address,
// one token. Every action is on a turn. A prompt is POST /api/v0/turns, which
// names the turn at once, even while it waits. A queued or running turn can be
// stopped. agentbus's OpenAPI description (/api/v0/openapi.json) is the
// contract.

import { createActiveTurns } from './activeTurns';
import { Usage } from '../types';
import { AuthSession, createAuthSession, stopIfEnded } from './connection';
import type { ApiOrigin } from './turns';
import { apiError, statusError } from './apiError';
import { turnOver, TurnState } from './turnState';

// A turn's state, with A2A's names (turnState.ts).
export type QueueState = TurnState;

// One turn as GET /api/v0/turns and GET /api/v0/turns/{id} send it.
export interface ApiTurn {
  id: string;
  session: string;
  // Its place in its session, from 1.
  number?: number;
  // turn, or review: a turn that reviews another (reviews names it).
  kind?: 'turn' | 'review';
  reviews?: string;
  agent: string;
  agent_id?: string;
  idempotency_key?: string;
  folder: string;
  folder_ref?: string;
  // The machine it ran or runs on (con_), as id in GET /api/v0/runners. For a
  // queued turn: the one that will run it, once that is decided. Absent: not
  // known.
  machine?: string;
  origin?: ApiOrigin;
  // The id of the turn's message (0.6.14): an answer delivered to the asker
  // names it in origin.reply_to.
  message?: string;
  // The whole prompt and reply are not on the list: GET /api/v0/turns/{id}
  // serves them, read from the record. The list carries facts only.
  prompt?: string;
  reply?: string;
  // Only on GET /api/v0/turns/{id}: every answer, oldest first.
  replies?: { text: string; time: string }[];
  model?: string;
  model_calls?: number;
  started_seq?: number;
  // When it was asked for, and when a runner started it. A queued turn has
  // not started.
  asked?: string;
  started?: string;
  ended?: string;
  state: QueueState;
  // For a queued turn: how many of its session's turns are before it.
  ahead?: number;
  // For a queued turn: no runner takes it before this time. Absent when it
  // may start at once.
  not_before?: string;
  // For a queued turn that its machine does not take yet: why, and a sentence
  // for the person. runner_finishing: its runner finishes its turns first.
  wait_reason?: string;
  wait_why?: string;
  stopped?: boolean;
  unsettled?: boolean;
  error?: string;
  // The last lines the agent wrote to stderr, when it exited with an error.
  error_tail?: string;
  outcome?: string;
  exit_code?: number;
  // A turn of the shell agent, once it ended: the end of what its line wrote
  // (16 KiB; only on GET /api/v0/turns/{id}), and all the bytes it wrote.
  output?: string;
  output_bytes?: number;
  usage?: Usage | null;
  cost_usd?: number;
  cost_complete?: boolean;
}

// The answer to POST /api/v0/turns.
export interface QueueStarted {
  session: string;
  turn: string;
  state: TurnState;
  ahead?: number;
  existing?: boolean;
  base_url?: string;
}

// What the screens call. One implementation talks to the agentbus API; the
// tests give their own.
export interface QueueSource {
  // The service's address.
  address: string;
  // How often to read the turns again, in ms. Tests set it low.
  pollMs?: number;
  // The newest turns of every session, queued ones first.
  listTurns(): Promise<ApiTurn[]>;
  // Stops a queued or running turn.
  stop(turnId: string): Promise<void>;
}

// The turn is over (turnState.ts: completed, failed, canceled).
export function ended(t: { state: string }): boolean {
  return turnOver(t.state);
}

// A key the API takes as idempotency_key: a retry of the same click makes
// no second turn.
export function newKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${rand}`;
}

// How many turns one read of the queue asks for.
export const LIST_LIMIT = 200;

export class TurnsClient implements QueueSource {
  private auth: AuthSession;

  constructor(
    public address: string,
    private token: string,
    auth?: AuthSession | (() => void)
  ) {
    this.auth = typeof auth === 'function' ? createAuthSession(auth) : (auth ?? createAuthSession());
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    if (this.auth.stopped) throw statusError('Unauthorized', 401);
    const res = await fetch(`${this.address}${path}`, init);
    if (res.status === 401) {
      this.auth.stop();
      throw statusError(await apiError(res), 401);
    }
    await stopIfEnded(this.auth, res);
    return res;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${this.token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await this.request(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw statusError(await apiError(res), res.status);
    return res.json();
  }

  private readonly readTurns = createActiveTurns(
    (before) => {
      const cursor = before === undefined ? '' : `&before=${encodeURIComponent(before)}`;
      return this.call('GET', `/api/v0/turns?limit=${LIST_LIMIT}${cursor}`);
    },
    async ({ id, session }) => {
      const path = `/api/v0/turns/${encodeURIComponent(id)}?session=${encodeURIComponent(session)}`;
      try {
        return await this.call('GET', path);
      } catch (err) {
        if (err instanceof Error && 'status' in err && err.status === 404) return null;
        throw err;
      }
    }
  );

  listTurns(): Promise<ApiTurn[]> {
    return this.readTurns();
  }

  async stop(turnId: string): Promise<void> {
    await this.call('POST', `/api/v0/turns/${encodeURIComponent(turnId)}/stop`);
  }

}

// The words and colour for a turn's state.
export function outcome(t: ApiTurn): { label: string; cls: string } {
  switch (t.state) {
    case 'submitted':
      return { label: STATE.submitted, cls: 'dim' };
    case 'working':
      return { label: STATE.working, cls: 'run' };
    case 'canceled':
      return { label: STATE.canceled, cls: 'dim' };
    case 'failed':
      return { label: t.error ? `${STATE.failed} · ${t.error}` : STATE.failed, cls: 'bad' };
    case 'completed':
      return { label: STATE.completed, cls: 'ok' };
  }
  return { label: t.state, cls: '' };
}

// Who ran a turn: the saved agent, else the harness, and the model when the
// turn names one. A queued turn may name neither yet.
export function agentLabel(t: ApiTurn): string {
  const who = t.agent_id || t.agent || 'agent';
  return t.model ? `${who} · ${t.model}` : who;
}

// m:ss from milliseconds.
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// How long the turn waited to start, and how long it ran (so far, while it
// runs). Undefined when it has not reached that point.
export function turnTimes(t: ApiTurn, now: number): { waitedMs?: number; ranMs?: number } {
  const ms = (s?: string) => (s ? new Date(s).getTime() : NaN);
  const out: { waitedMs?: number; ranMs?: number } = {};
  const asked = ms(t.asked);
  const started = t.state === 'submitted' ? NaN : ms(t.started);
  if (!isNaN(asked) && !isNaN(started)) out.waitedMs = Math.max(0, started - asked);
  else if (t.state === 'submitted' && !isNaN(asked)) out.waitedMs = Math.max(0, now - asked);
  if (!isNaN(started)) {
    const end = ms(t.ended);
    out.ranMs = Math.max(0, (isNaN(end) ? now : end) - started);
  }
  return out;
}
