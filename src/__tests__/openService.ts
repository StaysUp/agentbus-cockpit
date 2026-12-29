// A small AgentBus for the tests of what is drawn as a session opens
// (openOnce.test.tsx): four sessions, each with what makes an open read more
// than its turns. It answers a path with plain data; the caller decides when.
//
// short: three turns, in a copy with changes not applied.
// long: 3,000 turns, in a copy with changes not applied.
// busy: a turn at work, and a message queued behind it.
// old: archived, so its end says what the archive removed.
import type { CockpitEvent } from '../types';

export const LONG = 3000;
const SEQ = 1_000_000;
const at = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();
const AGENT = 'a_builder';

interface Row {
  id: string;
  session: string;
  number?: number;
  started_seq?: number;
  state: string;
  [k: string]: unknown;
}

const turn = (session: string, n: number, state = 'completed'): Row => ({
  id: `${session}-${n}`,
  session,
  number: n,
  started_seq: n * 10,
  started: at(n),
  asked: at(n),
  ended: state === 'working' ? undefined : at(n),
  state,
  agent: 'claude',
  agent_id: AGENT,
  model: 'opus',
  model_calls: 1,
  folder: '/w/app',
  usage: { input_tokens: 10, output_tokens: 5 },
  cost_usd: 0.01,
  cost_complete: true,
});

export interface OpenService {
  turns: Record<string, Row[]>;
  queued: Row[];
  // The answer to one GET: its status and body.
  get(path: string, params: URLSearchParams): [number, unknown];
  // The event with the next seq, for the stream.
  event(e: Partial<CockpitEvent> & { kind: string }): CockpitEvent;
}

export function openService(first = 'short'): OpenService {
  const many = (s: string, n: number) => Array.from({ length: n }, (_, i) => turn(s, i + 1));
  const turns: Record<string, Row[]> = {
    short: many('short', 3),
    long: many('long', LONG),
    busy: [...many('busy', 2), turn('busy', 3, 'working')],
    old: many('old', 2),
  };
  const queued: Row[] = [{ ...turn('busy', 4, 'submitted'), number: undefined, started_seq: undefined, started: undefined, ended: undefined, asked: at(4) }];
  let seq = SEQ;
  const base = { client: '', folder: '/w/app', folder_ref: 'f1', resumable: true, first_agent: 'claude', first_agent_id: AGENT, agent: 'claude', agent_id: AGENT, usage: { input_tokens: 10, output_tokens: 5 }, cost_usd: 1, cost_complete: true };
  const sessions = () =>
    Object.keys(turns)
      .sort((a, b) => Number(b === first) - Number(a === first))
      .map((id) => ({
        ...base,
        id,
        title: `The ${id} one`,
        started: at(1),
        last: at(turns[id].length),
        open: turns[id].at(-1)!.state === 'working',
        turns: turns[id].length,
        state: turns[id].at(-1)!.state,
        workspace: `ws_${id}`,
        // The archived one is an old Copy session.
        mode: id === 'old' ? 'copy' : 'direct',
        archived: id === 'old',
      }));
  const events = (t: Row): CockpitEvent[] => {
    const e = { session: t.session, turn: t.id, exchange: `x-${t.id}`, time: t.started as string, agent: 'claude', agent_id: AGENT };
    const s = t.started_seq!;
    const out = [
      { ...e, id: `${t.id}a`, seq: s, kind: 'turn.started', text: `message ${t.id}` },
      { ...e, id: `${t.id}b`, seq: s + 1, kind: 'model.requested', model: 'opus' },
    ];
    if (t.state === 'working') out.push({ ...e, id: `${t.id}t`, seq: s + 2, kind: 'tool.requested', tool_id: 't1', tool_name: 'Bash', tool_input: { command: 'npm test' } } as never);
    else out.push({ ...e, id: `${t.id}c`, seq: s + 2, kind: 'model.responded', status: 200, text: `reply ${t.id}`, stop_reason: 'end_turn' } as never, { ...e, id: `${t.id}d`, seq: s + 3, kind: 'turn.completed', outcome: 'finished' } as never);
    return out as CockpitEvent[];
  };
  const find = (id: string) => [...queued, ...Object.values(turns).flat()].find((t) => t.id === id);
  const get = (path: string, params: URLSearchParams): [number, unknown] => {
    const p = path.replace('/api/v0/', '');
    const stamp = { store: 'st', seq };
    if (p === 'sessions') return [200, { ...stamp, sessions: sessions(), next_before: null }];
    if (p === 'turns') {
      const s = params.get('session');
      const before = Number(params.get('before') ?? Infinity);
      const limit = Number(params.get('limit') ?? 100);
      const all = s ? turns[s] : Object.values(turns).flatMap((l) => l.slice(-10));
      const rows = [...all].reverse().filter((t) => t.started_seq! < before);
      const page = rows.slice(0, limit);
      const wait = before === Infinity ? queued.filter((q) => !s || q.session === s) : [];
      return [200, { ...stamp, turns: [...wait, ...page], next_before: rows.length > page.length ? page.at(-1)!.started_seq : null }];
    }
    const one = p.match(/^turns\/([^/]+)$/);
    if (one) {
      const t = find(one[1]);
      return t ? [200, { ...stamp, turn: { ...t, prompt: `message ${t.id}`, reply: t.state === 'completed' ? `reply ${t.id}` : undefined } }] : [404, { error: 'no such turn' }];
    }
    const evs = p.match(/^sessions\/([^/]+)\/events$/);
    if (evs) {
      const t = find(params.get('turn') ?? '');
      const kinds = params.getAll('kind').join(',');
      const gone = [
        { id: 'ar', seq: 5000, kind: 'session.archived', session: evs[1], time: at(5000), archived: true, archive_why: 'person' },
        { id: 'fr', seq: 5001, kind: 'files.removed', session: evs[1], time: at(5000), machine: 'con_1', removed: { event: 'ar', copy: true, copy_bytes: 340e6 } },
      ];
      return [200, { store: 'st', events: t ? events(t) : kinds.includes('archived') && evs[1] === 'old' ? gone : [], next_after: null }];
    }
    if (p === 'agents') return [200, { agents: [{ id: AGENT, name: 'Builder', harness: 'claude', access: 'subscription' }] }];
    if (p === 'secrets') return [200, { secrets: [] }];
    if (p === 'runners')
      return [200, { runners: [{ id: 'con_1', name: 'laptop', machine: 'con_1', online: true, reported_at: at(1), harnesses: [{ id: 'claude', name: 'claude', found: true, login: 'no', accesses: [{ kind: 'subscription', label: 'plan', models: [] }] }] }], pending: [] }];
    if (p === 'folders') return [200, { folders: [{ ref: 'f1', name: 'app' }] }];
    if (p === 'ons') return [200, { ons: [] }];
    if (p === 'settings') return [200, { created: at(0) }];
    if (p === 'version') return [200, { version: '0.7.5' }];
    if (p === 'harnesses') return [200, { harnesses: [] }];
    if (p === 'integrations') return [200, { integrations: [] }];
    return [404, { error: `no route ${p}` }];
  };
  return {
    turns,
    queued,
    get,
    event: (e) => ({ id: `p${++seq}`, seq, time: at(LONG + 1), session: 'short', ...e }) as CockpitEvent,
  };
}
