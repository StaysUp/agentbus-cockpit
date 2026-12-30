import { messageOf, MessageState, sentOf, STEER_API } from './steer';
import { ARCHIVE_KINDS } from './lifecycle';
import { sessionAgentBody } from './sessionAgent';
import { type AutomationsApi, automationsApi } from './automations';
import { type Ask, IntegrationsApi, integrationsApi } from './integrations';
import { ApiKey, apiKeysOf, CostRow, KeyMade, KeyPolicy, KeyRequest, KeySignIn, MadeKey } from './apiKeys';
import { AgentCreate, AgentPackage, CatalogPackage, catalogOf, checkedOf, PackageChecked, packageOf, packagesOf, PackageSummary } from './packages';
import { sessionStartBody } from './sessionStart';
import {
  QueuedTurn,
  SecretStatus,
  SubscriptionList,
  SubscriptionState,
  CallContext,
  CockpitEvent,
  DataSource,
  SessionEventsOptions,
  AgentFields,
  Harness,
  ModelList,
  ModelOption,
  SavedAgent,
  RunRequest,
  SessionSetup,
  RunnerInfo,
  RunnersRead,
  VersionInfo,
  SessionList,
  SessionSummary,
  ShellRun,
  Started,
  Turn,
  TurnContext,
  SessionContext,
  TurnDetail,
  TurnList,
  AppSummary,
  AppDef,
  TurnText,
} from '../types';
import { FolderInfo } from './folders';
import { BrowseHttp, FolderListing, listFolder, makeFolder } from './folderBrowse';
import { COMMAND_KINDS, shellRun } from './shell';
import { ApiTurn } from './jobs';
import { extractCleanPrompt, turnDetail, turnOrigin } from './turns';
import { turnOver, turnState } from './turnState';
import { AuthSession, createAuthSession, isUnauthorized, stopIfEnded } from './connection';
import { apiError, statusError } from './apiError';

export interface LiveDataSourceConfig {
  baseUrl?: string; // defaults to http://127.0.0.1:8787
  token?: string;
  retryBaseMs?: number; // first reconnect wait, doubled each failure; default 1000
  retryMaxMs?: number; // longest reconnect wait; default 30000
  // How long to wait for stream headers or for the next bytes of an open
  // stream. The service sends a ping every 15 seconds; default 45000.
  idleMs?: number;
  // A typed folder's check (POST /api/v0/workspaces or /sessions answered
  // 202 with a machine action), and Browse: how often the action is read
  // again, and how long before the cockpit gives up. Defaults 500 and 30000.
  folderCheckPollMs?: number;
  folderCheckTimeoutMs?: number;
  // Called once if any authenticated request answers 401 (key revoked or
  // invalid). auth lets Cockpit share one gate across LiveDataSource and
  // TurnsClient.
  onUnauthorized?: (words?: string) => void;
  auth?: AuthSession;
}

// A folder.check machine action, as a typed folder's 202 and GET
// /api/v0/machine-actions/{id} give it. result.workspace names the workspace
// a POST /api/v0/workspaces check makes, from the start.
interface CheckAction {
  id: string;
  state?: string;
  refused?: string;
  result?: { workspace?: string; folder_ref?: string; folder_refs?: string[] };
}

interface Snapshot {
  store: string;
  seq: number;
  sessions: SessionSummary[];
}

// The service's words for why a turn failed: a string, or an object with a
// message. Anything else, or only spaces, is no words.
export function turnError(v: unknown): string | undefined {
  const msg = typeof v === 'string' ? v : (v as { message?: unknown } | null)?.message;
  return typeof msg === 'string' && msg.trim() !== '' ? msg.trim() : undefined;
}

// A session's archived field: true, or the time it was archived.
export function isArchived(v: unknown): boolean {
  return v === true || (typeof v === 'string' && v !== '');
}

// A listed turn as the screens read it. n is its place, oldest first; the
// turn's own number is used when the service gives it.
// How many turns one read of a session's turns asks for: opening a session
// reads this many, and each scroll to the top of what is shown, this many more.
export const TURN_PAGE = 50;

// One page of GET /api/v0/turns.
interface TurnPage {
  store: string;
  seq: number;
  turns?: ApiTurn[];
  next_before?: number | null;
}

// The rows of a session's turns read so far, newest first, with the newest
// page's cursor, and the before of the next older page (null: none is left).
interface KeptTurns {
  read: number;
  store: string;
  seq: number;
  rows: ApiTurn[];
  next: number | null;
}

// A page's rows without the turns still submitted.
function started(rows: ApiTurn[] | undefined): ApiTurn[] {
  return (rows ?? []).filter((t) => t.state !== 'submitted');
}

function turnRow(t: ApiTurn, n: number): Turn {
  const startMs = new Date(t.started ?? '').getTime();
  const endMs = t.ended ? new Date(t.ended).getTime() : NaN;
  return {
    id: t.id,
    turnNumber: typeof t.number === 'number' && t.number > 0 ? t.number : n,
    sessionId: t.session,
    startedAt: t.started ?? '',
    endedAt: t.ended,
    durationMs: isNaN(endMs - startMs) ? undefined : Math.max(0, endMs - startMs),
    // The list carries facts only. The whole prompt and reply come from the
    // single turn (getTurnText), loaded for each turn the cockpit shows.
    prompt: '',
    reply: undefined,
    model: t.model || undefined,
    modelCalls: typeof t.model_calls === 'number' ? t.model_calls : undefined,
    agent: t.agent || undefined,
    agentId: t.agent_id || undefined,
    key: t.idempotency_key || undefined,
    folder: t.folder || undefined,
    folderRef: t.folder_ref || undefined,
    machine: t.machine || undefined,
    origin: turnOrigin(t.origin),
    retry: t.origin?.kind === 'retry' || undefined,
    state: t.state,
    error: turnError((t as { error?: unknown }).error),
    errorTail: turnError(t.error_tail),
    exitCode: typeof t.exit_code === 'number' ? t.exit_code : undefined,
    outputBytes: typeof t.output_bytes === 'number' ? t.output_bytes : undefined,
    stopped: t.stopped === true || t.state === 'canceled' || undefined,
    outcome: t.outcome,
    usage: t.usage ?? null,
    costUsd: typeof t.cost_usd === 'number' ? t.cost_usd : null,
    costComplete: t.cost_complete !== false,
    startedSeq: t.started_seq,
  };
}

// How often a folder the machine is still checking is asked about again.
export const FOLDER_CHECK_POLL_MS = 500;

// Uses the client API, as its OpenAPI description (/api/v0/openapi.json) says.
export class LiveDataSource implements DataSource {
  private baseUrl: string;
  private token?: string;
  private retryBaseMs: number;
  private retryMaxMs: number;
  private idleMs: number;
  private folderCheckPollMs: number;
  private folderCheckTimeoutMs: number;
  // The session-list read in flight, and the one read queued after it.
  private listRunning: Promise<Snapshot> | null = null;
  private listNext: Promise<Snapshot> | null = null;
  private auth: AuthSession;

  constructor(config: LiveDataSourceConfig = {}) {
    this.baseUrl = config.baseUrl || 'http://127.0.0.1:8787';
    this.token = config.token;
    this.retryBaseMs = config.retryBaseMs ?? 1000;
    this.retryMaxMs = config.retryMaxMs ?? 30000;
    this.idleMs = config.idleMs ?? 45000;
    this.folderCheckPollMs = config.folderCheckPollMs ?? FOLDER_CHECK_POLL_MS;
    this.folderCheckTimeoutMs = config.folderCheckTimeoutMs ?? 30000;
    this.auth = config.auth ?? createAuthSession(config.onUnauthorized);
  }

  private headers(accept = 'application/json'): Record<string, string> {
    const headers: Record<string, string> = { Accept: accept };
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;
    return headers;
  }

  // Every authenticated API call goes through here so the first 401 marks the
  // session unauthorized, aborts active subscriptions, and blocks any new
  // request from starting. A 403 that ends the sign-in does the same
  // (stopIfEnded). needed: the cockpit cannot run without this read.
  private async request(url: string, init?: RequestInit, needed = false): Promise<Response> {
    if (this.auth.stopped) throw statusError('Unauthorized', 401);
    const res = await fetch(url, init);
    if (res.status === 401) {
      this.auth.stop();
    }
    await stopIfEnded(this.auth, res, needed);
    return res;
  }

  // GET /api/v0/sessions: the sessions and the store and seq they were taken at.
  // GET /api/v0/sessions: every session, newest activity first, a page at a
  // time, as GET /turns does. Later pages pass the first page's store and seq
  // (after) to pin the snapshot and before = the previous page's next_before,
  // so a session that gains activity meanwhile keeps its place and none is
  // skipped. A page from another store means the store changed mid-read: read
  // the list again once.
  private async snapshot(): Promise<Snapshot> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const sessions: SessionSummary[] = [];
      let first: { store: string; seq: number } | null = null;
      let before: number | null = null;
      let restart = false;
      for (;;) {
        const params = new URLSearchParams();
        // Fetch archived sessions too; the screen hides them by default and a
        // "Show archived" toggle reveals them, filtering by the archived flag.
        params.set('archived', 'true');
        if (first !== null) {
          params.set('store', first.store);
          params.set('after', String(first.seq));
        }
        if (before !== null) params.set('before', String(before));
        const q = params.toString();
        const res = await this.request(`${this.baseUrl}/api/v0/sessions${q ? `?${q}` : ''}`, { headers: this.headers() }, true);
        // The pinned store changed: the service answers 409, so read again from
        // the new store's first page rather than failing the whole read.
        if (res.status === 409 && first !== null) {
          restart = true;
          break;
        }
        if (!res.ok) throw statusError(`Failed to fetch sessions: ${res.status} ${res.statusText}`, res.status);
        const data = await res.json();
        if (first === null) first = { store: data.store, seq: data.seq };
        else if (data.store !== first.store) {
          restart = true;
          break;
        }
        for (const s of (data.sessions || []) as SessionSummary[]) {
          sessions.push({
            ...s,
            // The service names a workspace and its mode on every session but
            // one with no folder, whose folder is then its scratch (0.7.5).
            ...(s.workspace || s.mode ? {} : { noFolder: true, folder: undefined }),
            title: s.title || s.id,
            archived: isArchived((s as { archived?: unknown }).archived) || undefined,
            // The latest turn's state, for display only.
            state: turnState(s.state),
          });
        }
        if (data.next_before === null || data.next_before === undefined) break;
        before = data.next_before;
      }
      if (restart) continue;
      return { store: first!.store, seq: first!.seq, sessions };
    }
    throw new Error('Store changed while reading the sessions; try again');
  }

  // readList is every session-list read: a list begun at or after the call.
  // One read is in flight at a time. A call while one runs waits for the
  // read queued after it, and every later call joins that same queued read.
  // So triggers never pile up faster than reads finish: a busy stream costs
  // at most one read running and one waiting. The queued read starts once
  // the running one ends, whether it worked or failed.
  private readList(): Promise<Snapshot> {
    if (!this.listRunning) {
      const run = this.snapshot();
      this.listRunning = run;
      const clear = () => {
        if (this.listRunning === run) this.listRunning = null;
      };
      run.then(clear, clear);
      return run;
    }
    if (!this.listNext) {
      const next = this.listRunning
        .catch(() => undefined)
        .then(() => {
          this.listNext = null;
          return this.readList();
        });
      this.listNext = next;
    }
    return this.listNext;
  }

  // The list with the store and seq it was computed at, so the screen can
  // order it against the stream.
  async getSessionList(): Promise<SessionList> {
    return this.readList();
  }

  async getSessions(): Promise<SessionSummary[]> {
    return (await this.readList()).sessions;
  }

  // GET /api/v0/turns?session=<id>: one session's turns, newest first, a page
  // at a time. The first page starts with the turns still queued: they are
  // left out here, since the conversation shows a queued message as its own
  // pending copy until its turn starts.
  //
  // Opening a session reads its newest page only (TURN_PAGE turns), so a long
  // session opens as fast as a short one. getOlderTurns reads one older page
  // at a time (before = the last page's next_before), as the person scrolls
  // up. Every row read is kept per session. A read after that asks for the
  // newest page only: every running or new turn is on it, and a turn that
  // left it had ended long before. The kept rows fill in the rest; a row on
  // the newest page replaces its kept copy. The list's cursor is the newest
  // page's.
  //
  // The kept rows are dropped, and the list starts over from the newest page,
  // when that page does not reach them (more than a page of turns started
  // since) or comes from another store. A list with a row that carries no number
  // is read whole, every page, as before paging: the cockpit could not
  // number a part of the list.
  private turnRead = 0;
  private kept = new Map<string, KeptTurns>();

  private async turnPage(sessionId: string, before: number | null): Promise<TurnPage> {
    const params = new URLSearchParams({ session: sessionId, limit: String(TURN_PAGE) });
    if (before !== null) params.set('before', String(before));
    const res = await this.request(`${this.baseUrl}/api/v0/turns?${params}`, { headers: this.headers() });
    if (!res.ok) throw statusError(`Failed to fetch turns: ${await apiError(res)}`, res.status);
    return res.json() as Promise<TurnPage>;
  }

  private turnList(sessionId: string, k: KeptTurns): TurnList {
    // A refresh can await several pages. Compare at publication, after its last await.
    const held = this.kept.get(sessionId);
    if (held?.store === k.store) {
      const sameHead = held.seq === k.seq &&
        held.rows.find((row) => row.started_seq)?.id === k.rows.find((row) => row.started_seq)?.id;
      // For the same head, a smaller before reaches farther back. Null means
      // the full history is loaded. Keep the rows and their cursor together.
      const heldReachesFurther = held.next === null || (k.next !== null && held.next < k.next);
      const keepHeld = held.seq > k.seq || (held.seq === k.seq &&
        (sameHead && held.next !== k.next ? heldReachesFurther : held.read > k.read));
      const read = Math.max(k.read, held.read);
      if (keepHeld) k = held;
      k.read = read;
    } else if (held && held.read > k.read) {
      // Store sequences are independent. Use read order across stores.
      k = held;
    }
    this.kept.set(sessionId, k);
    const rows = [...k.rows].reverse().map((t, i) => turnRow(t, i + 1));
    return { store: k.store, seq: k.seq, turns: rows, older: k.next !== null };
  }

  async getTurns(sessionId: string): Promise<TurnList> {
    const read = ++this.turnRead;
    for (let attempt = 0; attempt < 2; attempt++) {
      const first = await this.turnPage(sessionId, null);
      // Two reads can be in flight at once. One that answers after a newer
      // one of the same store is older than what is kept: what is kept stands.
      const held = this.kept.get(sessionId);
      if (held && held.store === first.store && held.seq > first.seq) return this.turnList(sessionId, held);
      const rows = started(first.turns);
      let next = first.next_before ?? null;
      const base = { read, store: first.store, seq: first.seq };
      // A newest page of queued turns only: read on until a turn that started,
      // so the running turn is in the list.
      let restart = false;
      while (rows.length === 0 && next !== null) {
        const data = await this.turnPage(sessionId, next);
        if (data.store !== first.store) {
          restart = true;
          break;
        }
        rows.push(...started(data.turns));
        next = data.next_before ?? null;
      }
      if (restart) continue;
      if (next === null) return this.turnList(sessionId, { ...base, rows, next: null });
      const kept = this.kept.get(sessionId);
      const onFirst = new Set(rows.map((t) => t.id));
      if (kept && kept.store === first.store && kept.rows.some((t) => onFirst.has(t.id))) {
        return this.turnList(sessionId, { ...base, rows: [...rows, ...kept.rows.filter((t) => !onFirst.has(t.id))], next: kept.next });
      }
      if (rows.every((t) => typeof t.number === 'number' && t.number > 0)) return this.turnList(sessionId, { ...base, rows, next });
      // No numbers: read every page, so the turns can be counted.
      let before: number | null = next;
      while (before !== null) {
        const data = await this.turnPage(sessionId, before);
        if (data.store !== first.store) {
          restart = true;
          break;
        }
        rows.push(...started(data.turns));
        before = data.next_before ?? null;
      }
      if (restart) continue;
      return this.turnList(sessionId, { ...base, rows, next: null });
    }
    throw new Error(`Store changed while reading the turns of ${sessionId}; try again`);
  }

  async getOlderTurns(sessionId: string): Promise<TurnList> {
    const kept = this.kept.get(sessionId);
    if (!kept) return this.getTurns(sessionId);
    if (kept.next === null) return this.turnList(sessionId, kept);
    const data = await this.turnPage(sessionId, kept.next);
    const now = this.kept.get(sessionId);
    if (!now) return this.getTurns(sessionId);
    if (now.store !== kept.store) return this.turnList(sessionId, now);
    if (data.store !== kept.store) {
      // The store changed: what is kept belongs to the old one.
      if (now === kept) this.kept.delete(sessionId);
      throw new Error(`Store changed while reading the turns of ${sessionId}; try again`);
    }
    // A read of the newest page may have changed what is kept meanwhile. The
    // page joins what is kept now only if that still ends where the page
    // starts; otherwise what is kept now is the answer.
    if (now.next !== kept.next) return this.turnList(sessionId, now);
    const have = new Set(now.rows.map((t) => t.id));
    const rows = [...now.rows, ...started(data.turns).filter((t) => !have.has(t.id))];
    return this.turnList(sessionId, { ...now, rows, next: data.next_before ?? null });
  }

  // GET /api/v0/sessions/<id>/events?turn=<turn>: one turn's events, paged
  // by next_after until it is null. A 409 means the store changed: start
  // over once. A turn id is unique only within its session, so the session
  // is in the path.
  async getTurn(sessionId: string, turnId: string): Promise<TurnDetail | null> {
    const path = `${this.baseUrl}/api/v0/sessions/${encodeURIComponent(sessionId)}/events`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const events: CockpitEvent[] = [];
      let cursor: { store: string; after: number } | null = null;
      let restart = false;
      for (;;) {
        const params = new URLSearchParams({ turn: turnId, limit: '1000' });
        if (cursor) {
          params.set('store', cursor.store);
          params.set('after', String(cursor.after));
        }
        const res = await this.request(`${path}?${params}`, { headers: this.headers() });
        if (res.status === 404) return null;
        if (res.status === 409) {
          restart = true;
          break;
        }
        if (!res.ok) throw new Error(`Failed to fetch turn events: ${await apiError(res)}`);
        const data = await res.json();
        events.push(...((data.events || []) as CockpitEvent[]));
        if (data.next_after === null || data.next_after === undefined) {
          return events.length > 0 ? turnDetail(events) : null;
        }
        cursor = { store: data.store, after: data.next_after };
      }
      if (!restart) break;
    }
    throw new Error(`Store changed twice while reading turn ${turnId}`);
  }

  // GET /api/v0/turns/<turn>/calls/<exchange>?full=<bool>: one call's
  // request, piece by piece, and its reply. The call must belong to the
  // turn. A 404 means no body is stored for it.
  async getCallContext(turn: string, exchange: string, full: boolean): Promise<CallContext> {
    const url = `${this.baseUrl}/api/v0/turns/${encodeURIComponent(turn)}/calls/${encodeURIComponent(exchange)}?full=${full}`;
    const res = await this.request(url, { headers: this.headers() });
    if (!res.ok) throw new Error(`${res.status}: ${await apiError(res)}`);
    const data = await res.json();
    return { ...data, pieces: Array.isArray(data.pieces) ? data.pieces : [] } as CallContext;
  }

  // GET /api/v0/harnesses: the harnesses the service can run an agent on,
  // whether it finds each, and the access and models each offers.
  async getHarnesses(): Promise<Harness[]> {
    const res = await this.request(`${this.baseUrl}/api/v0/harnesses`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    const data = await res.json();
    return Array.isArray(data.harnesses) ? data.harnesses : [];
  }

  // GET /api/v0/harnesses/<harness>/models?access=<access>: the models an
  // access can use now. Only ids and labels of the right shape are kept.
  async getModels(harness: string, access: string, refresh = false): Promise<ModelList> {
    const params = new URLSearchParams({ access });
    if (refresh) params.set('refresh', 'true');
    const res = await this.request(`${this.baseUrl}/api/v0/harnesses/${encodeURIComponent(harness)}/models?${params}`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    const data = await res.json();
    const models: ModelOption[] = Array.isArray(data.models)
      ? data.models
          .filter((m: unknown): m is { id: string; label?: unknown } => !!m && typeof (m as { id?: unknown }).id === 'string')
          .map((m: { id: string; label?: unknown }) => (typeof m.label === 'string' && m.label ? { id: m.id, label: m.label } : { id: m.id }))
      : [];
    return {
      harness,
      access,
      models,
      source: typeof data.source === 'string' ? data.source : '',
      ...(typeof data.fetched_at === 'string' ? { fetched_at: data.fetched_at } : {}),
      ...(typeof data.error === 'string' && data.error ? { error: data.error } : {}),
    };
  }

  // GET /api/v0/turns/<id>?session=<id>: a queued message's turn. A turn
  // that ended without ever starting (stopped while queued, or refused) did
  // not run the message, and says why when it can. A turn that started is
  // in the session's list, which shows it.
  async queuedTurn(session: string, turn: string): Promise<QueuedTurn> {
    const params = new URLSearchParams({ session });
    const res = await this.request(`${this.baseUrl}/api/v0/turns/${encodeURIComponent(turn)}?${params}`, { headers: this.headers() });
    if (!res.ok) throw statusError(await apiError(res), res.status);
    const t = ((await res.json()) as { turn?: ApiTurn }).turn;
    if (!t) return { ended: false, failed: false };
    const ended = turnOver(t.state);
    const started = !!t.started_seq;
    const failed = ended && !started && t.state !== 'completed';
    const why = t.error || (t.state === 'canceled' ? 'stopped before it started' : `the turn ${t.state}`);
    return { ended, failed, why: failed ? why : undefined, startedSeq: t.started_seq || undefined };
  }

  // GET /api/v0/turns/<id>?session=<id>: the whole prompt and reply of one
  // turn, read from the record. The turn list carries neither, so the cockpit
  // loads each shown turn's text from here. The prompt has system reminders
  // taken out, as the former list preview did.
  async getTurnText(session: string, turn: string): Promise<TurnText> {
    const params = new URLSearchParams({ session });
    const res = await this.request(`${this.baseUrl}/api/v0/turns/${encodeURIComponent(turn)}?${params}`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    const t = ((await res.json()) as { turn?: ApiTurn }).turn;
    const replies = Array.isArray(t?.replies) ? t.replies.filter((r) => typeof r?.text === 'string' && r.text !== '') : [];
    return {
      prompt: extractCleanPrompt(t?.prompt ?? ''),
      reply: t?.reply || undefined,
      replies: replies.length ? replies : undefined,
      output: typeof t?.output === 'string' && t.output !== '' ? t.output : undefined,
    };
  }

  // GET /api/v0/agents: the saved agents, in the order they were made.
  async listAgents(): Promise<SavedAgent[]> {
    const res = await this.request(`${this.baseUrl}/api/v0/agents`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    const data = await res.json();
    return Array.isArray(data.agents) ? data.agents : [];
  }

  // GET /api/v0/agents/{id}: 404 when there is no such agent, 403 when the key
  // may not read it.
  async agentMissing(id: string): Promise<boolean> {
    const res = await this.request(`${this.baseUrl}/api/v0/agents/${encodeURIComponent(id)}`, { headers: this.headers() });
    if (res.status === 404) return true;
    if (!res.ok) throw new Error(await apiError(res));
    return false;
  }

  // POST /api/v0/agents: 201 with the new agent; 400 with why a field is refused.
  // It is made from a package, and the body's own fields lie over the package's
  // (DESIGN_packages 5.2).
  async createAgent(f: AgentCreate): Promise<SavedAgent> {
    return this.send('POST', '/api/v0/agents', f);
  }

  // GET /api/v0/packages?kind=agent: the agent packages.
  async listAgentPackages(): Promise<PackageSummary[]> {
    const res = await this.request(`${this.baseUrl}/api/v0/packages?kind=agent`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    return packagesOf(await res.json());
  }

  // GET /api/v0/packages: the catalog, each with what it needs.
  async listPackages(): Promise<CatalogPackage[]> {
    const res = await this.request(`${this.baseUrl}/api/v0/packages`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    return catalogOf(await res.json());
  }

  // GET /api/v0/packages/agent/{name}: one agent package, whole.
  async getAgentPackage(name: string): Promise<AgentPackage> {
    const res = await this.request(`${this.baseUrl}/api/v0/packages/agent/${encodeURIComponent(name)}`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    return packageOf(await res.json());
  }

  // POST /api/v0/packages/check: whether a file is a package. It stores nothing.
  async checkAgentPackage(file: string): Promise<PackageChecked> {
    const res = await this.request(`${this.baseUrl}/api/v0/packages/check`, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/yaml' },
      body: file,
    });
    if (!res.ok) throw new Error(await apiError(res));
    return checkedOf(await res.json());
  }

  // GET /api/v0/packages/{kind}/{name}: a package's whole description, the
  // text agents read.
  async packageText(kind: string, name: string): Promise<string> {
    const res = await this.request(`${this.baseUrl}/api/v0/packages/${encodeURIComponent(kind)}/${encodeURIComponent(name)}`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    const d = ((await res.json()) as { description?: unknown }).description;
    return typeof d === 'string' ? d : '';
  }

  // PUT /api/v0/agents/<id>: the agent's fields replaced, its id kept.
  async updateAgent(id: string, f: AgentFields): Promise<SavedAgent> {
    return this.send('PUT', `/api/v0/agents/${encodeURIComponent(id)}`, f);
  }

  // DELETE /api/v0/agents/<id>: 204. Its sessions take no more turns.
  async removeAgent(id: string): Promise<void> {
    const res = await this.request(`${this.baseUrl}/api/v0/agents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(await apiError(res));
  }

  // The apps control serves: the list as facts only, then one app's full
  // definition from the single tool route.
  async listApps(): Promise<AppSummary[]> {
    const res = await this.request(`${this.baseUrl}/api/v0/tools`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    const body = (await res.json()) as { tools?: AppSummary[] };
    return body.tools ?? [];
  }

  async getApp(name: string): Promise<AppDef> {
    const res = await this.request(`${this.baseUrl}/api/v0/tools/${encodeURIComponent(name)}`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    return (await res.json()) as AppDef;
  }

  async addApp(def: AppDef | { from: { package: string } }): Promise<AppDef> {
    const res = await this.request(`${this.baseUrl}/api/v0/tools`, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify(def),
    });
    if (!res.ok) throw new Error(await apiError(res));
    return (await res.json()) as AppDef;
  }

  // GET /api/v0/subscriptions: null when the service connects none (404).
  async listSubscriptions(): Promise<SubscriptionList | null> {
    const res = await this.request(`${this.baseUrl}/api/v0/subscriptions`, { headers: this.headers() });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(await apiError(res));
    const data = await res.json();
    const subs: SubscriptionState[] = Array.isArray(data.subscriptions) ? data.subscriptions : [];
    return { subscriptions: subs };
  }

  // GET /api/v0/secrets: what is set, never a value. null when the service
  // keeps no secrets (404).
  async listSecrets(): Promise<SecretStatus[] | null> {
    const res = await this.request(`${this.baseUrl}/api/v0/secrets`, { headers: this.headers() });
    if (res.status === 404) return null;
    if (!res.ok) throw Object.assign(new Error(await apiError(res)), { status: res.status });
    const data = await res.json();
    const list: unknown[] = Array.isArray(data?.secrets) ? data.secrets : [];
    return list.filter((x): x is SecretStatus => !!x && typeof (x as SecretStatus).name === 'string' && typeof (x as SecretStatus).set === 'boolean');
  }

  // PUT /api/v0/secrets/<kind>/<name>: the value in the body only, never in
  // a URL. A new secret sends If-None-Match: *; a replace sends its version,
  // quoted, in If-Match. 200 with the status and its new version.
  async putSecret(name: string, value: string, version?: string): Promise<SecretStatus> {
    const headers: Record<string, string> = { ...this.headers(), 'Content-Type': 'application/json' };
    if (version === undefined) headers['If-None-Match'] = '*';
    else headers['If-Match'] = quoted(version);
    const res = await this.request(`${this.baseUrl}/api/v0/secrets/${secretPath(name)}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ value }),
    });
    if (!res.ok) throw Object.assign(new Error(await apiError(res)), { status: res.status });
    const st = (await res.json().catch(() => ({}))) as Partial<SecretStatus>;
    const tag = res.headers.get('ETag');
    return { ...st, name, set: true, ...(st.version ? {} : tag ? { version: tag.replace(/^W\//, '').replace(/^"|"$/g, '') } : {}) };
  }

  // DELETE /api/v0/secrets/<kind>/<name> with its version in If-Match: 204.
  async removeSecret(name: string, version: string): Promise<void> {
    const res = await this.request(`${this.baseUrl}/api/v0/secrets/${secretPath(name)}`, {
      method: 'DELETE',
      headers: { ...this.headers(), 'If-Match': quoted(version) },
    });
    if (!res.ok) throw Object.assign(new Error(await apiError(res)), { status: res.status });
  }

  // The integrations (data/integrations.ts).
  integrations(): IntegrationsApi {
    return integrationsApi(this.ask);
  }

  // The automations (data/automations.ts).
  automations(): AutomationsApi {
    return automationsApi(this.ask);
  }

  private ask: Ask = async (method, path, body) => {
    const res = await this.request(`${this.baseUrl}${path}`, {
      method,
      headers: body === undefined ? this.headers() : { ...this.headers(), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw Object.assign(new Error(await apiError(res)), { status: res.status });
    return res.status === 204 ? undefined : res.json();
  };

  // GET /api/v0/keys: the keys not revoked, never a value.
  async listApiKeys(): Promise<ApiKey[]> {
    const res = await this.request(`${this.baseUrl}/api/v0/keys`, { headers: this.headers() });
    if (!res.ok) throw statusError(await apiError(res), res.status);
    return apiKeysOf(await res.json());
  }

  // GET /api/v0/keys/me: the key this cockpit calls with.
  async ownApiKey(): Promise<ApiKey> {
    const res = await this.request(`${this.baseUrl}/api/v0/keys/me`, { headers: this.headers() });
    if (!res.ok) throw statusError(await apiError(res), res.status);
    return res.json();
  }

  // POST /api/v0/keys: 201 with the key's value, this once. A reply that
  // cannot be read is never quoted: a parser's own error may hold part of it.
  async createApiKey(req: KeyRequest): Promise<MadeKey> {
    const res = await this.request(`${this.baseUrl}/api/v0/keys`, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    if (!res.ok) throw new Error(await apiError(res));
    const made = (await res.json().catch(() => null)) as MadeKey | null;
    if (typeof made?.key !== 'string' || !made.key) throw new Error('The key may have been made, but the reply could not be read. Look for it in the list.');
    return made;
  }

  // PATCH /api/v0/keys/<id> {version, policy}: the key with its new version.
  // 409: changed since that version; the error carries the one in force.
  async updateApiKey(id: string, version: number, policy: KeyPolicy): Promise<ApiKey> {
    const res = await this.request(`${this.baseUrl}/api/v0/keys/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ version, policy }),
    });
    if (res.status === 409) {
      const body = (await res.json().catch(() => null)) as { error?: unknown; version?: unknown } | null;
      const words = typeof body?.error === 'string' ? body.error : 'The key changed since it was read.';
      throw Object.assign(new Error(words), { status: 409, stale: { words, version: typeof body?.version === 'number' ? body.version : version } });
    }
    if (!res.ok) throw statusError(await apiError(res), res.status);
    return res.json();
  }

  // GET /api/v0/keys/<id>/made: what a revoke would end, and what goes on.
  async apiKeyMade(id: string): Promise<KeyMade> {
    const res = await this.request(`${this.baseUrl}/api/v0/keys/${encodeURIComponent(id)}/made`, { headers: this.headers() });
    if (!res.ok) throw statusError(await apiError(res), res.status);
    const d = (await res.json()) as Partial<KeyMade>;
    return {
      ends: { keys: apiKeysOf(d.ends), agents: d.ends?.agents ?? [], automations: d.ends?.automations ?? [], ons: d.ends?.ons ?? [], signins: d.ends?.signins ?? 0 },
      goes_on: { turns: d.goes_on?.turns ?? [], ons: d.goes_on?.ons ?? [] },
    };
  }

  // DELETE /api/v0/keys/<id>: 204. It and every key below it are refused from
  // the next use; running turns finish.
  async revokeApiKey(id: string): Promise<void> {
    const res = await this.request(`${this.baseUrl}/api/v0/keys/${encodeURIComponent(id)}`, { method: 'DELETE', headers: this.headers() });
    if (!res.ok) throw statusError(await apiError(res), res.status);
  }

  // GET /api/v0/keys/<id>/signins: its cockpit sign-ins not ended, never a token.
  async listKeySignIns(id: string): Promise<KeySignIn[]> {
    const res = await this.request(`${this.baseUrl}/api/v0/keys/${encodeURIComponent(id)}/signins`, { headers: this.headers() });
    if (!res.ok) throw statusError(await apiError(res), res.status);
    return ((await res.json()) as { signins?: KeySignIn[] }).signins ?? [];
  }

  // DELETE /api/v0/keys/<id>/signins/<signin>: 204. That browser is signed out;
  // the key and all it made go on.
  async endKeySignIn(id: string, signIn: string): Promise<void> {
    const res = await this.request(`${this.baseUrl}/api/v0/keys/${encodeURIComponent(id)}/signins/${encodeURIComponent(signIn)}`, { method: 'DELETE', headers: this.headers() });
    if (!res.ok) throw statusError(await apiError(res), res.status);
  }

  // GET /api/v0/costs?by=…&from=…: every page of rows, all summed at the first
  // page's store and seq. A 409 says the store changed: read once more.
  async listCosts(by: 'acting_key' | 'starting_key' | 'agent', from: string): Promise<CostRow[]> {
    for (let attempt = 0; ; attempt++) {
      const out: CostRow[] = [];
      let q = new URLSearchParams({ by, from, limit: '1000' });
      for (;;) {
        const res = await this.request(`${this.baseUrl}/api/v0/costs?${q}`, { headers: this.headers() });
        if (res.status === 409 && attempt === 0) break;
        if (!res.ok) throw statusError(await apiError(res), res.status);
        const d = (await res.json()) as { store: string; seq: number; costs?: CostRow[]; next_before?: number | null };
        out.push(...(d.costs ?? []));
        if (d.next_before === null || d.next_before === undefined) return out;
        q = new URLSearchParams({ by, from, limit: '1000', before: String(d.next_before), store: d.store, after: String(d.seq) });
      }
    }
  }

  // GET /api/v0/settings: the one settings route left. It changes nothing.
  async getSettings(): Promise<{ created?: string }> {
    const res = await this.request(`${this.baseUrl}/api/v0/settings`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    return res.json();
  }

  // PATCH /api/v0/sessions/<id>: a new name for the session. It answers with
  // the session.renamed it stored; the list names the session by it.
  async renameSession(sessionId: string, title: string): Promise<void> {
    await this.send('PATCH', `/api/v0/sessions/${encodeURIComponent(sessionId)}`, { title });
  }

  // PATCH /api/v0/sessions/<id> archived: true|false. A refusal rejects with
  // the API's words.
  async archiveSession(sessionId: string, archived: boolean): Promise<void> {
    await this.send('PATCH', `/api/v0/sessions/${encodeURIComponent(sessionId)}`, { archived });
  }

  // GET /api/v0/sessions/<id>/events?kind=session.archived,files.removed:
  // oldest first, paged by next_after until it is null.
  async getArchiveEvents(sessionId: string): Promise<CockpitEvent[]> {
    return this.eventsOfKinds(sessionId, ARCHIVE_KINDS);
  }

  // GET /api/v0/sessions/<id>/events: every event of the session, oldest
  // first, 1000 a page, paged by next_after until it is null. A 409 means
  // the store changed: start over once, and the count starts over with it.
  // After each page onProgress hears how many events are read so far. An
  // aborted signal cancels the request in flight and rejects with an
  // AbortError; no later page is asked for.
  async getSessionEvents(sessionId: string, opts: SessionEventsOptions = {}): Promise<unknown[]> {
    const { signal, onProgress } = opts;
    const path = `${this.baseUrl}/api/v0/sessions/${encodeURIComponent(sessionId)}/events`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const events: unknown[] = [];
      let cursor: { store: string; after: number } | null = null;
      for (;;) {
        signal?.throwIfAborted();
        const params = new URLSearchParams({ limit: '1000' });
        if (cursor) {
          params.set('store', cursor.store);
          params.set('after', String(cursor.after));
        }
        const res = await this.request(`${path}?${params}`, { headers: this.headers(), signal });
        if (res.status === 409) break;
        if (!res.ok) throw new Error(await apiError(res));
        const data = await res.json();
        events.push(...((data.events || []) as unknown[]));
        onProgress?.(events.length);
        // A Cancel heard in onProgress stops even the last page from counting.
        signal?.throwIfAborted();
        if (data.next_after === null || data.next_after === undefined) return events;
        cursor = { store: data.store, after: data.next_after };
      }
    }
    throw new Error(`Store changed twice while reading session ${sessionId}; try again`);
  }

  // GET /api/v0/sessions/<id>/events?kind=<the command kinds>: the session's
  // "!" command events from before AgentBus 0.5, read-only, oldest first,
  // paged by next_after until it is null.
  async getCommands(sessionId: string): Promise<ShellRun[]> {
    return (await this.eventsOfKinds(sessionId, COMMAND_KINDS)).map(shellRun).filter((r): r is ShellRun => !!r);
  }

  // GET /api/v0/sessions/<id>/events?kind=context.added
  async getNotes(sessionId: string, range?: { store?: string; from?: number; before?: number }): Promise<CockpitEvent[]> {
    return this.eventsOfKinds(sessionId, ['context.added'], range);
  }

  // Every event of the session of these kinds, oldest first; with a range, only
  // those from its seq on, and no page after the one that reaches before.
  private async eventsOfKinds(sessionId: string, kinds: readonly string[], range: { store?: string; from?: number; before?: number } = {}): Promise<CockpitEvent[]> {
    const { store, from, before } = range;
    const out: CockpitEvent[] = [];
    let cursor: { store: string; after: number } | null = store && from ? { store, after: from - 1 } : null;
    for (;;) {
      const params = new URLSearchParams({ kind: kinds.join(','), limit: '1000' });
      if (cursor) {
        params.set('store', cursor.store);
        params.set('after', String(cursor.after));
      }
      const res = await this.request(`${this.baseUrl}/api/v0/sessions/${encodeURIComponent(sessionId)}/events?${params}`, {
        headers: this.headers(),
      });
      if (!res.ok) throw new Error(await apiError(res));
      const data = await res.json();
      out.push(...((data.events || []) as CockpitEvent[]));
      if (data.next_after === null || data.next_after === undefined || (before !== undefined && data.next_after >= before)) return out;
      cursor = { store: data.store, after: data.next_after };
    }
  }

  // POST /api/v0/workspaces: the folder (or folder_ref), as it is: mode direct,
  // the only one the service makes. Returns
  // the workspace's id, once it exists.
  //
  // A typed path is checked by its machine's runner first. The service then
  // answers 202 with a folder.check machine action (postChecked), whose
  // result.workspace names the workspace it makes. A typed path therefore
  // always carries a key; one is made here when the request has none.
  // req.onChecking is called once, on the first 202. A folder_ref alone
  // answers 201 at once, as before.
  async createWorkspace(req: SessionSetup): Promise<string> {
    const wsBody: Record<string, unknown> = {};
    if (req.folder_ref) wsBody.folder_ref = req.folder_ref;
    else if (req.folder) wsBody.folder = req.folder;
    if (req.machine) wsBody.machine = req.machine;
    wsBody.mode = 'direct';
    const typed = 'folder' in wsBody;
    const key = req.idempotency_key || (typed ? newKey() : undefined);
    if (key) wsBody.idempotency_key = key;
    const ws = await this.postChecked<{ workspace?: string }>('/api/v0/workspaces', wsBody, req.onChecking);
    if (ws.body.workspace) return ws.body.workspace;
    if (ws.action?.result?.workspace) return ws.action.result.workspace;
    throw new Error('the service named no workspace');
  }

  // A POST that names a folder its machine may check first. While it checks,
  // the service answers 202 with a folder.check machine action: its id in
  // id, and for a workspace, the workspace it makes in result.workspace. The
  // action is read at GET /api/v0/machine-actions/{id} every
  // folderCheckPollMs while it is queued. Refused throws its reason, in the
  // service's words. Done sends the same POST, with the same
  // idempotency_key, once more, and its answer is returned (2xx) or thrown
  // in the service's words; a second 202 is waited on the same way.
  // onChecking is called once, on the first 202.
  private async postChecked<T>(
    path: string,
    body: Record<string, unknown>,
    onChecking?: () => void
  ): Promise<{ body: T; action?: CheckAction }> {
    const deadline = Date.now() + this.folderCheckTimeoutMs;
    let told = false;
    let action: CheckAction | undefined;
    for (;;) {
      const res = await this.request(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { ...this.headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.status !== 202) {
        if (!res.ok) throw Object.assign(new Error(await apiError(res)), { status: res.status });
        return { body: (await res.json()) as T, action };
      }
      // 202: the machine is checking the folder, as a machine action.
      const got = (await res.json().catch(() => ({}))) as CheckAction;
      if (!got.id) throw new Error('the service named no machine action');
      action = got;
      if (!told) {
        told = true;
        onChecking?.();
      }
      action = await this.checkDone(action, deadline);
    }
  }

  // checkDone reads machine action a until it is no longer queued, and
  // returns it done. A refused action throws its reason.
  private async checkDone(a: CheckAction, deadline: number): Promise<CheckAction> {
    let cur = a;
    for (;;) {
      if (cur.state === 'refused' || cur.refused) throw new Error(cur.refused || 'the machine refused the folder; send it again');
      if (cur.state === 'done') return { ...a, ...cur, result: { ...a.result, ...cur.result } };
      if (Date.now() + this.folderCheckPollMs > deadline)
        throw new Error('the machine did not check the folder in time; send it again');
      await new Promise((r) => setTimeout(r, this.folderCheckPollMs));
      const r = await this.request(`${this.baseUrl}/api/v0/machine-actions/${encodeURIComponent(a.id)}`, { headers: this.headers() });
      if (!r.ok) throw new Error(await apiError(r));
      cur = (await r.json()) as CheckAction;
    }
  }

  // A new session is three calls in order, each noun created by its own POST
  // (his API rules, 2026-11-21): workspace (createWorkspace, when the dialog
  // starts) -> session -> turn (these two, when the first message is sent).
  // The turn carries no folder or mode; its workspace owns them. One
  // idempotency_key covers the session and the turn, so a retry reuses them.
  // The name goes on the session, the first message on its turn. The folder is
  // not re-checked -- createWorkspace did that.
  async startInWorkspace(workspace: string, req: RunRequest): Promise<Started> {
    const key = req.idempotency_key;
    const sBody: Record<string, unknown> = { workspace };
    Object.assign(sBody, sessionAgentBody(req.sessionAgent));
    if (req.title) sBody.title = req.title;
    if (key) sBody.idempotency_key = key;
    const session = await this.send<{ session: string }>('POST', '/api/v0/sessions', sBody);

    const tBody: Record<string, unknown> = { session: session.session, agent: req.agent, prompt: req.prompt };
    if (req.model) tBody.model = req.model;
    if (key) tBody.idempotency_key = key;
    return this.post('/api/v0/turns', tBody);
  }

  // A new session of a Direct agent, in the folder itself
  // (data/sessionStart.ts): POST /api/v0/sessions with the agent and the
  // folder, no workspace, then its first turn. A typed folder is checked by
  // its machine there (202 until done), so it always carries a key. One
  // idempotency_key covers the session and the turn, so a retry reuses them.
  async startSession(req: RunRequest): Promise<Started> {
    const sBody = sessionStartBody(req);
    if (req.title) sBody.title = req.title;
    const key = req.idempotency_key || (req.folder ? newKey() : undefined);
    if (key) sBody.idempotency_key = key;
    const { body: session } = await this.postChecked<{ session: string }>('/api/v0/sessions', sBody, req.onChecking);
    const tBody: Record<string, unknown> = { session: session.session, agent: req.agent, prompt: req.prompt };
    if (req.model) tBody.model = req.model;
    if (key) tBody.idempotency_key = key;
    return this.post('/api/v0/turns', tBody);
  }

  // POST /api/v0/turns with session: the next turn of a session, in its own
  // folder, on the saved agent req.agent names (the service requires one). 202
  // {session, turn, state}, with state queued and ahead when it waits behind
  // the session's running turn; 404 for an unknown session; 409 when the
  // session cannot be continued from here.
  async sendMessage(
    sessionId: string,
    req: { prompt: string; model?: string; agent?: string; idempotency_key?: string }
  ): Promise<Started> {
    const body: Record<string, unknown> = { session: sessionId, prompt: req.prompt };
    if (req.model) body.model = req.model;
    if (req.agent) body.agent = req.agent;
    if (req.idempotency_key) body.idempotency_key = req.idempotency_key;
    const started = await this.post('/api/v0/turns', body);
    return { ...started, sent: sentOf(started) };
  }

  // GET /api/v0/sessions/{id}/messages/{message}: where a message stands.
  async getMessage(session: string, message: string): Promise<MessageState | null> {
    const res = await this.request(`${this.baseUrl}${STEER_API.messagePath(session, message)}`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    return messageOf(await res.json());
  }

  // POST /api/v0/turns/<id>/stop: 202 when the service stops the turn (a
  // queued one at once), or is stopping it already; 409 when the turn has
  // ended.
  async stopTurn(turnId: string): Promise<'stopping' | 'not-running'> {
    const res = await this.request(`${this.baseUrl}/api/v0/turns/${encodeURIComponent(turnId)}/stop`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (res.status === 409) return 'not-running';
    if (!res.ok) throw new Error(await apiError(res));
    return 'stopping';
  }

  // GET /api/v0/turns/<id>/context: the turn's context size, cache split and
  // what its largest prompt was made of. Read from the record, nothing stored.
  async getTurnContext(sessionId: string, turnId: string): Promise<TurnContext> {
    const res = await this.request(
      `${this.baseUrl}/api/v0/turns/${encodeURIComponent(turnId)}/context?session=${encodeURIComponent(sessionId)}`,
      { headers: this.headers() }
    );
    if (!res.ok) throw new Error(await apiError(res));
    return res.json();
  }

  // GET /api/v0/sessions/<id>/context: the session's token totals and a page of
  // its turns, newest first, so the context's growth is visible. before is the
  // previous page's next_before; absent for the newest page.
  async getSessionContext(sessionId: string, before?: number): Promise<SessionContext> {
    const q = new URLSearchParams();
    if (before != null) q.set('before', String(before));
    const qs = q.toString();
    const res = await this.request(
      `${this.baseUrl}/api/v0/sessions/${encodeURIComponent(sessionId)}/context${qs ? `?${qs}` : ''}`,
      { headers: this.headers() }
    );
    if (!res.ok) throw new Error(await apiError(res));
    return res.json();
  }

  // GET /api/v0/folders: the folders the runners own, by reference.
  async listFolders(): Promise<FolderInfo[]> {
    const res = await this.request(`${this.baseUrl}/api/v0/folders`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    const body = await res.json();
    return Array.isArray(body?.folders) ? body.folders : [];
  }

  // Browse and New folder (data/folderBrowse.ts holds the routes).
  private browseHttp(): BrowseHttp {
    return {
      baseUrl: this.baseUrl,
      headers: this.headers(),
      pollMs: this.folderCheckPollMs,
      timeoutMs: this.folderCheckTimeoutMs,
      fetch: (input, init) => this.request(String(input), init),
    };
  }

  async browseFolder(req: { machine?: string; path?: string }): Promise<FolderListing> {
    return listFolder(this.browseHttp(), req);
  }

  async makeFolder(req: { machine?: string; path: string; name: string }): Promise<string> {
    return makeFolder(this.browseHttp(), req);
  }

  // GET /api/v0/runners: the machines control knows, one runner each.
  async listRunners(): Promise<RunnerInfo[]> {
    const res = await this.request(`${this.baseUrl}/api/v0/runners`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    const body = await res.json();
    return Array.isArray(body?.runners) ? body.runners : [];
  }

  // GET /api/v0/runners whole: the runners and the machines waiting for
  // approval.
  async readRunners(): Promise<RunnersRead> {
    const res = await this.request(`${this.baseUrl}/api/v0/runners`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    const body = await res.json();
    return {
      runners: Array.isArray(body?.runners) ? body.runners : [],
      pending: Array.isArray(body?.pending) ? body.pending : [],
      record: body?.record ?? null,
    };
  }

  // POST /api/v0/runners/pending/{id}/approve, with the code the machine shows.
  async approveMachine(id: string, code: string): Promise<void> {
    const res = await this.request(`${this.baseUrl}/api/v0/runners/pending/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    if (!res.ok) throw new Error(await apiError(res));
  }

  // POST /api/v0/runners/pending/{id}/refuse
  async refuseMachine(id: string): Promise<void> {
    const res = await this.request(`${this.baseUrl}/api/v0/runners/pending/${encodeURIComponent(id)}/refuse`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(await apiError(res));
  }

  // POST /api/v0/runners/{id}/remove: an offline runner leaves the list, and
  // its token works no more.
  async removeRunner(id: string): Promise<void> {
    const res = await this.request(`${this.baseUrl}/api/v0/runners/${encodeURIComponent(id)}/remove`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(await apiError(res));
  }

  // PUT /api/v0/runners/{id}/turns-at-once: how many delegated turns the
  // machine runs at once, 1 to 64, or null for its own default. 200 with the
  // runner; 400 with the API's words for a number out of range.
  async setTurnsAtOnce(id: string, n: number | null): Promise<RunnerInfo> {
    return this.send<RunnerInfo>('PUT', `/api/v0/runners/${encodeURIComponent(id)}/turns-at-once`, { turns_at_once: n });
  }

  async getVersion(): Promise<VersionInfo> {
    const res = await this.request(`${this.baseUrl}/api/v0/version`, { headers: this.headers() });
    if (!res.ok) throw new Error(await apiError(res));
    return res.json();
  }

  private async post(path: string, body: unknown): Promise<Started> {
    return this.send<Started>('POST', path, body);
  }

  private async send<T>(method: string, path: string, body: unknown): Promise<T> {
    const res = await this.request(`${this.baseUrl}${path}`, {
      method,
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw Object.assign(new Error(await apiError(res)), { status: res.status });
    return res.json();
  }

  // Startup per the spec: take a snapshot, then stream everything after its
  // store and seq, handing the snapshot's sessions to onSnapshot. On 409 the
  // store changed: take a new snapshot, hand it over, and stream from there. Any other failure (a
  // rejected fetch, a broken or closed stream) waits and reconnects from the
  // last store and seq seen; the wait doubles from retryBaseMs to retryMaxMs and
  // goes back to the start once a connection delivers. Unsubscribing stops it.
  subscribe(
    onEvent: (event: CockpitEvent) => void,
    onSnapshot?: (sessions: SessionSummary[], cursor?: { store: string; seq: number }) => void,
    onState?: (up: boolean) => void
  ): () => void {
    const controller = new AbortController();
    const signal = controller.signal;
    const stopOnAuth = () => controller.abort();
    if (this.auth.stopped) controller.abort();
    else this.auth.signal.addEventListener('abort', stopOnAuth);
    const cleanupAuth = () => this.auth.signal.removeEventListener('abort', stopOnAuth);

    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        if (signal.aborted) return resolve();
        const finish = () => {
          clearTimeout(t);
          signal.removeEventListener('abort', finish);
          resolve();
        };
        const t = setTimeout(finish, ms);
        signal.addEventListener('abort', finish);
      });

    const run = async () => {
      try {
        let cursor: { store: string; after: number } | null = null;
        let delay = this.retryBaseMs;
        let resets = 0;
        while (!signal.aborted) {
          try {
            if (!cursor) {
              // One snapshot gives both the list the screen shows and the cursor.
              const snap = await this.readList();
              if (signal.aborted) return;
              cursor = { store: snap.store, after: snap.seq };
              onSnapshot?.(snap.sessions, { store: snap.store, seq: snap.seq });
            }
            const params = new URLSearchParams({ store: cursor.store, after: String(cursor.after) });
            // Each connection has its own abort, so a silent one is closed and
            // opened again without ending the subscription.
            const conn = new AbortController();
            const stopConn = () => conn.abort();
            signal.addEventListener('abort', stopConn);
            let idle: ReturnType<typeof setTimeout> | null = null;
            let silent = false;
            const heard = () => {
              if (idle) clearTimeout(idle);
              idle = setTimeout(() => {
                silent = true;
                conn.abort();
              }, this.idleMs);
            };
            // A proxy can stall before fetch returns headers. Give the body
            // a fresh idle interval once the headers arrive.
            heard();
            try {
              const res = await this.request(`${this.baseUrl}/api/v0/events?${params}`, {
                headers: this.headers('text/event-stream'),
                signal: conn.signal,
              }, true);
              // A 401 is terminal: request() has already marked the session
              // unauthorized, so end the loop without reporting a reconnect.
              if (res.status === 401) return;
              if (res.status === 409) {
                cursor = null; // the next snapshot is handed over with onSnapshot
                // Start over at once; a second 409 in a row waits like a failure.
                resets++;
                if (resets === 1) continue;
                throw new Error('store changed again');
              }
              if (!res.ok || !res.body) throw new Error(`Event stream failed: ${res.status}`);
              heard();
              onState?.(true);
              const c: { store: string; after: number } = cursor;
              await readStream(
                res.body,
                (e) => {
                  if (typeof e.seq === 'number') c.after = e.seq;
                  delay = this.retryBaseMs;
                  resets = 0;
                  deliver(onEvent, e);
                },
                heard,
                conn.signal
              );
            } finally {
              if (idle) clearTimeout(idle);
              signal.removeEventListener('abort', stopConn);
            }
            if (silent) throw new Error(`no data for ${this.idleMs} ms`);
          } catch (err) {
            if (signal.aborted || this.auth.stopped || isUnauthorized(err)) return;
            console.warn('Event stream interrupted, reconnecting:', err);
          }
          if (signal.aborted || this.auth.stopped) return;
          onState?.(false);
          await wait(delay);
          delay = Math.min(delay * 2, this.retryMaxMs);
        }
      } finally {
        cleanupAuth();
      }
    };

    run();
    return () => {
      cleanupAuth();
      controller.abort();
    };
  }
}

// The API's own words for a refusal: the body's error (or message) field,
// else its text, else the status.
// A fresh idempotency key: a random UUID where the browser offers one.
function newKey(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

// A secret's name, kind/name, as a path: each part escaped, the slash kept.
function secretPath(name: string): string {
  return name.split('/').map(encodeURIComponent).join('/');
}

// A version as If-Match takes it: in double quotes, once.
function quoted(v: string): string {
  return v.startsWith('"') || v.startsWith('W/') ? v : `"${v}"`;
}

// Hands one event to the screen's handler. A handler that throws is a bug of
// the cockpit, not a malformed event or a broken stream: it is said as such,
// and the stream goes on. The cursor is already past the event, so it would
// be lost: the handler is handed an events.dropped in its place, which reads
// again what the event would have changed (its session, or every one).
export function deliver(onEvent: (e: CockpitEvent) => void, e: CockpitEvent): void {
  try {
    onEvent(e);
  } catch (err) {
    console.error(`Could not handle the ${e.kind} event ${e.id}; reading again what it changed:`, err);
    if (e.kind === 'events.dropped') return;
    const job = typeof e.job_session === 'string' && e.job_session ? e.job_session : undefined;
    const session = job ?? e.session;
    const gap: CockpitEvent = {
      id: `${e.id}.unhandled`,
      kind: 'events.dropped',
      time: e.time,
      session,
      ...(session ? { sessions: [session] } : { all_sessions: true }),
    };
    try {
      onEvent(gap);
    } catch (again) {
      console.error(`Could not read again what the ${e.kind} event ${e.id} changed:`, again);
    }
  }
}

// Reads a text/event-stream body and calls onEvent for each `data:` message.
// onData, when given, is called for every chunk read, a ping included. An
// abort of `stop` cancels the read, whatever the fetch does with its body.
async function readStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (e: CockpitEvent) => void,
  onData?: () => void,
  stop?: AbortSignal
) {
  const reader = body.getReader();
  stop?.addEventListener('abort', () => reader.cancel().catch(() => {}));
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    onData?.();
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const raw of lines) {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      if (line === '') {
        // A blank line ends one message.
        // Only the parse is guarded here: an error of onEvent is its own
        // (deliver), and is not called a malformed event.
        if (data.length > 0) {
          let event: unknown;
          try {
            event = JSON.parse(data.join('\n'));
          } catch (err) {
            event = err;
          }
          if (typeof event === 'object' && event !== null && !(event instanceof Error)) onEvent(event as CockpitEvent);
          else console.error('Malformed event in stream:', event);
        }
        data = [];
      } else if (line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
      }
      // id:, event: and ": ping" comments need nothing here.
    }
  }
}
