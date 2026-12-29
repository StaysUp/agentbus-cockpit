// @vitest-environment jsdom
// The lists of turns and machines are read when an event says they changed
// (data/listEvents.ts), and polled while the stream is down. The real live source
// runs here, on a fake service and a fake clock.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import recorded from '../../testdata/sessions-v0.jsonl?raw';
import { App, SESSIONS_POLL_MS } from '../App';
import { RUNNERS_SLOW_MS } from '../components/RunnersList';
import { TurnsClient } from '../data/jobs';
import { listsOf } from '../data/listEvents';
import { LiveDataSource } from '../data/LiveDataSource';
import { QUEUE_SLOW_MS } from '../data/useJobs';
import { resetClock } from '../data/liveStatus';
import { CockpitEvent, PendingMachine, RunnerInfo } from '../types';
import { resetAttention } from '../utils/tabAttention';
import { click, flush, render, Rendered, unmountAll } from './helpers';

const BASE = 'http://svc.test';
const START = Date.parse('2026-12-23T10:00:00Z');
const RUNNER_KINDS = ['runner.enrolled', 'runner.gone', 'runner.reported', 'runner.removed'];
const PAGE_KINDS = ['runner.asked', 'runner.declined', 'runner.back'];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const machine = (id: string, over: Partial<RunnerInfo> = {}): RunnerInfo => ({
  id,
  machine: id,
  name: id.replace('con_', ''),
  role: 'runner',
  online: true,
  last_seen: new Date().toISOString(),
  reported_at: new Date().toISOString(),
  capacity: 4,
  delegated: { at_once: 4, busy: 0, waiting: 0 },
  labels: [],
  harnesses: [{ name: 'claude', found: true, version: '2.1.319', login: 'yes' }],
  ...over,
});

interface Row {
  id: string;
  session: string;
  state: string;
  [key: string]: unknown;
}

function fakeService() {
  const enc = new TextEncoder();
  const streams = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const reads: Record<string, number> = {};
  const held: (() => void)[] = [];
  const s = {
    store: 'st_1',
    seq: 100,
    version: '9.0.0',
    turns: [{ id: 't_1', session: 's1', number: 1, agent: 'claude', state: 'completed', asked: '2026-12-23T09:00:00Z' }] as Row[],
    // The machines, and those waiting to join.
    runners: [machine('con_a'), machine('con_b')],
    pending: [] as PendingMachine[],
    failRunners: false,
    // The sessions listed beside s1.
    others: [] as string[],
    // The event stream alone is down.
    eventsDown: false,
    // Reads of these sessions' own turns fail; or wait until release().
    failSessions: [] as string[],
    holdSessions: false,
    rowState: 'completed',
    message: { state: 'pending' } as Record<string, unknown>,
    // The answer to a sent message.
    sent: { session: 's1', turn: 't_2', state: 'pending', message: 'm_1', steer: 'offered' } as Record<string, unknown>,
    // Stored events per turn id, returned by GET /sessions/{id}/events?turn=.
    eventsByTurn: {} as Record<string, CockpitEvent[]>,
    // The next this many reads of the turn list fail.
    failTurns: 0,
    // Reads of the turn list wait until release().
    holdTurns: false,
  };
  const count = (k: string) => (reads[k] = (reads[k] ?? 0) + 1);
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const p = url.pathname.replace('/api/v0', '');
    if (p === '/events') {
      count('/events');
      if (s.eventsDown) return json({ error: 'no stream' }, 503);
      if (url.searchParams.get('store') !== s.store) return json({ error: 'another store' }, 409);
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          streams.add(c);
          init?.signal?.addEventListener('abort', () => {
            if (streams.delete(c)) c.error(new DOMException('aborted', 'AbortError'));
          });
        },
      });
      return new Response(body, { status: 200 });
    }
    if (p === '/turns' && init?.method === 'POST') return json(s.sent, 202);
    if (p === '/turns' && !url.searchParams.get('session')) {
      count('/turns');
      if (s.failTurns > 0) {
        s.failTurns--;
        return json({ error: 'busy' }, 500);
      }
      const answer = json({ store: s.store, seq: s.seq, turns: s.turns, next_before: null });
      if (s.holdTurns) await new Promise<void>((r) => held.push(r));
      return answer;
    }
    count(p === '/turns' ? '/turns?session' : p);
    if (p === '/turns') {
      const id = url.searchParams.get('session')!;
      count(`/turns of ${id}`);
      if (s.holdSessions) await new Promise<void>((done) => held.push(done));
      if (s.failSessions.includes(id)) return json({ error: 'busy' }, 500);
      return json({ store: s.store, seq: s.seq, turns: s.turns.filter((t) => t.session === id), next_before: null });
    }
    if (p === '/sessions')
      return json({
        store: s.store,
        seq: s.seq,
        sessions: ['s1', ...s.others].map((id) => ({ id, agent: 'claude', first_agent_id: 'a1', title: `Session ${id}`, started: '2026-12-23T09:00:00Z', last: '2026-12-23T09:00:00Z', open: false, turns: 1, resumable: true, state: s.rowState })),
        next_before: null,
      });
    if (p === '/runners') return s.failRunners ? json({ error: 'busy' }, 500) : json({ runners: s.runners, pending: s.pending });
    if (p === '/agents') return json({ agents: [{ id: 'a1', name: 'Claude', harness: 'claude', access: 'subscription' }] });
    if (p === '/version') return json({ version: s.version, modified: false });
    if (p.startsWith('/turns/')) return json({ turn: s.turns.find((t) => p === `/turns/${t.id}`) ?? null });
    if (p.includes('/messages/')) return json(s.message);
    if (p.endsWith('/events')) {
      const turn = url.searchParams.get('turn') ?? '';
      return json({ store: s.store, seq: s.seq, events: s.eventsByTurn[turn] ?? [] });
    }
    return json({ error: 'not found' }, 404);
  });
  const send = (line: string) => streams.forEach((c) => c.enqueue(enc.encode(`${line}\n\n`)));
  return {
    s,
    fetch,
    // The service pings an idle stream; pass() sends one each step.
    ping: () => send(': ping'),
    reads,
    streams,
    // One event on the stream. A kind with no session has none, as sent.
    push: (e: Partial<CockpitEvent> & { kind: string }) => {
      const seq = ++s.seq;
      send(`data: ${JSON.stringify({ id: `e${seq}`, seq, time: new Date().toISOString(), ...e })}`);
    },
    drop: () => {
      for (const c of streams) c.close();
      streams.clear();
    },
    release: () => {
      s.holdTurns = s.holdSessions = false;
      held.splice(0).forEach((r) => r());
    },
    zero: () => Object.keys(reads).forEach((k) => delete reads[k]),
    n: (k: string) => reads[k] ?? 0,
  };
}

let svc: ReturnType<typeof fakeService>;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  resetClock();
  document.title = 'AgentBus';
  svc = fakeService();
  vi.stubGlobal('fetch', svc.fetch);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  unmountAll();
  setVisibility('visible');
  window.history.replaceState(null, '', '/');
  resetAttention();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

function setVisibility(v: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  Object.defineProperty(document, 'hidden', { value: v === 'hidden', configurable: true });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}

async function pass(ms: number, step = 500) {
  for (let left = ms; left > 0; left -= step) {
    svc.ping();
    await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(step, left))));
    await flush();
  }
}

// The app, open and settled, with the counts at zero.
async function open() {
  const r = await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 't' })} queue={new TurnsClient(BASE, 't')} />);
  for (let i = 0; i < 10; i++) await flush();
  await pass(3000);
  expect(r.container.querySelector('#convo')?.getAttribute('data-session')).toBe('s1');
  svc.zero();
  return r;
}

const LISTS = ['/turns'];
const counts = () => Object.fromEntries(LISTS.map((k) => [k, svc.n(k)]));

describe('the lists follow events', () => {
  it('60 s with no event read no turns or sessions', async () => {
    await open();
    await pass(60_000);
    expect({ ...counts(), sessions: svc.n('/sessions') }).toEqual({ '/turns': 0, sessions: 0 });
  });

  it.each([
    ['turn.asked', { turn: 't_2', job_session: 's1' }, ['/turns']],
    ['turn.taken', { turn: 't_2', job_session: 's1' }, ['/turns']],
    ['turn.started', { session: 's1', turn: 't_2' }, ['/turns']],
    ['turn.ended', { turn: 't_2', job_session: 's1', state: 'completed' }, ['/turns']],
    ['on.registered', { job_session: 's1', on: { id: 'on_1', event: 'turn.completed' } }, []],
    ['on.removed', { job_session: 's1', on: { id: 'on_1', event: 'turn.completed', reason: 'fired' } }, []],
    // From before 0.7.4: nothing waits for a person, so it changes no list.
    ['approval.requested', { session: 's1', turn: 't_1', approval: 'ap_1' }, []],
  ] as [string, object, string[]][])('%s reads its lists once, within a second', async (kind, fields, lists) => {
    await open();
    svc.push({ kind, ...fields });
    await pass(1000);
    expect(counts()).toEqual(Object.fromEntries(LISTS.map((k) => [k, lists.includes(k) ? 1 : 0])));
    await pass(10_000);
    expect(svc.n('/turns')).toBe(lists.includes('/turns') ? 1 : 0);
    // An event with no session asks for no session's events.
    expect(svc.n('/sessions/undefined/events')).toBe(0);
  });

  it('a message the running turn took as a note leaves the queue: its context.added reads the turns', async () => {
    await open();
    svc.push({ kind: 'context.added', session: 's1', turn: 't_1', added: [{ kind: 'instructions', text: 'x' }] });
    await pass(1000);
    expect(svc.n('/turns')).toBe(0);
    svc.push({ kind: 'context.added', session: 's1', turn: 't_1', added: [{ kind: 'note', note: 1, message: 'm_1', text: 'x' }] });
    await pass(1000);
    expect(svc.n('/turns')).toBe(1);
  });

  it('thirty events close together cause one or two reads', async () => {
    await open();
    for (let i = 0; i < 30; i++) {
      svc.push({ kind: 'turn.asked', turn: `t_${i + 2}`, job_session: 's1' });
      await pass(10, 10);
    }
    await pass(2000);
    expect(svc.n('/turns')).toBeGreaterThanOrEqual(1);
    expect(svc.n('/turns')).toBeLessThanOrEqual(2);
  });

  it('an event during a read is followed by one more read, and the last state shows', async () => {
    const r = await open();
    svc.s.holdTurns = true;
    svc.push({ kind: 'turn.asked', turn: 't_2', job_session: 's1' });
    await pass(1000);
    expect(svc.n('/turns')).toBe(1);
    // The read in flight answers with the old list; two events come meanwhile.
    svc.s.turns = [...svc.s.turns, { id: 't_2', session: 's1', number: 2, agent: 'claude', state: 'submitted', asked: '2026-12-23T10:00:00Z', prompt: 'the queued words', origin: { kind: 'asked' } }];
    svc.push({ kind: 'turn.asked', turn: 't_2', job_session: 's1' });
    svc.push({ kind: 'turn.asked', turn: 't_3', job_session: 's1' });
    await pass(1000);
    expect(svc.n('/turns')).toBe(1);
    svc.release();
    await pass(1000);
    expect(svc.n('/turns')).toBe(2);
    expect(r.container.textContent).toContain('the queued words');
  });

  it('a read that fails is tried again, then no more', async () => {
    await open();
    svc.s.failTurns = 2;
    svc.push({ kind: 'turn.asked', turn: 't_2', job_session: 's1' });
    await pass(10_000);
    expect(svc.n('/turns')).toBe(3);
    await pass(60_000);
    expect(svc.n('/turns')).toBe(3);
  });

  it('a reconnect reads each list once', async () => {
    await open();
    svc.drop();
    await pass(10_000);
    expect(svc.streams.size).toBe(1);
    expect(counts()).toEqual({ '/turns': 1 });
  });

  it('a new store reads each list once', async () => {
    await open();
    svc.s.store = 'st_2';
    svc.drop();
    await pass(10_000);
    expect(svc.streams.size).toBe(1);
    expect(counts()).toEqual({ '/turns': 1 });
  });

  it('a turn on screen that ends reads its session once; nothing reads it while it runs', async () => {
    svc.s.turns = [{ ...svc.s.turns[0], state: 'working', started: '2026-12-23T10:00:00Z', started_seq: 90 }];
    const r = await open();
    const state = () => r.container.querySelector('#convo .tb .tb-state')?.textContent;
    expect(state()).toBeTruthy();
    await pass(20_000);
    expect(svc.n('/turns/t_1')).toBe(0);
    svc.s.turns = [{ ...svc.s.turns[0], state: 'completed', ended: '2026-12-23T10:00:20Z' }];
    svc.push({ kind: 'turn.ended', turn: 't_1', job_session: 's1', state: 'completed' });
    await pass(1000);
    expect(state()).toBeUndefined();
  });

  // Control stores context.added before it marks the message delivered: every
  // read here still says pending, and lists the message's turn as queued.
  const NOTE = { kind: 'context.added', session: 's1', turn: 't_1', added: [{ kind: 'note', note: 1, message: 'm_1', text: 'also this', from: { kind: 'person' } }] };
  const working = () => ({ ...svc.s.turns[0], state: 'working', agent_id: 'a1', started: '2026-12-23T10:00:00Z', started_seq: 90 });
  const MESSAGE = '/sessions/s1/messages/m_1';
  async function send(r: Rendered, text: string) {
    const box = r.container.querySelector('#c-reply textarea') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => void r.container.querySelector('#c-reply form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  }

  it('a message given as a note leaves pending and shows only in its turn, though its read still says pending', async () => {
    svc.s.turns = [working()];
    const r = await open();
    await send(r, 'also this');
    await pass(20_000);
    expect(svc.n(MESSAGE)).toBe(1);
    expect(r.container.querySelectorAll('.tb.pending')).toHaveLength(1);
    expect(r.container.querySelector('.m-steer')).toBeNull();
    svc.push(NOTE);
    await pass(1000);
    expect(r.container.querySelector('.tb.pending')).toBeNull();
    expect(r.container.querySelectorAll('.m-steer[data-message="m_1"]')).toHaveLength(1);
    expect(r.container.querySelector('#convo')!.textContent!.match(/also this/g)).toHaveLength(1);
    await pass(20_000);
    expect(r.container.querySelector('.tb.pending')).toBeNull();
    expect(r.container.querySelectorAll('.m-steer[data-message="m_1"]')).toHaveLength(1);
    expect(svc.n(MESSAGE)).toBeLessThanOrEqual(2);
  });

  it('a note given before the send was answered leaves pending and shows only in its turn', async () => {
    svc.s.turns = [working()];
    const r = await open();
    svc.push(NOTE);
    await pass(1000);
    await send(r, 'also this');
    await pass(1000);
    expect(r.container.querySelector('.tb.pending')).toBeNull();
    expect(r.container.querySelectorAll('.m-steer[data-message="m_1"]')).toHaveLength(1);
    expect(r.container.querySelector('#convo')!.textContent!.match(/also this/g)).toHaveLength(1);
  });

  it('a delivered message shows only in its turn with a queued result waiting, after later turns, and after reload', async () => {
    const queuedResult: Row = {
      id: 't_res',
      session: 's1',
      number: 2,
      agent: 'claude',
      state: 'submitted',
      asked: '2026-12-23T10:00:05Z',
      prompt: 'the reviewer finished',
      origin: { kind: 'result', session: 's_child', turn: 'tc_1', agent: 'a_rev' },
    };
    svc.s.turns = [working(), queuedResult];
    const r = await open();
    // Queued result sits in the queue before the steer is sent.
    expect(r.container.querySelectorAll('.tb.pending')).toHaveLength(1);
    expect(r.container.textContent).toContain('the reviewer finished');

    // Send steer while turn 1 works and the result waits in the queue.
    await send(r, 'also this');
    await pass(1000);
    expect(r.container.querySelectorAll('.tb.pending')).toHaveLength(2);
    expect(r.container.querySelector('#convo')!.textContent!.match(/also this/g)).toHaveLength(1);

    // Turn 1 takes the steer note: only one copy inside turn 1, none below the queued result.
    const storedNote = { id: 'e_note', seq: 101, time: '2026-12-23T10:00:10Z', ...NOTE } as unknown as CockpitEvent;
    svc.s.eventsByTurn['t_1'] = [storedNote];
    svc.push(NOTE);
    await pass(1000);
    expect(r.container.querySelectorAll('.tb.pending')).toHaveLength(1);
    expect(r.container.querySelector('.tb.pending')!.textContent).toContain('the reviewer finished');
    expect(r.container.querySelector('.tb.pending')!.textContent).not.toContain('also this');
    expect(r.container.querySelectorAll('.m-steer[data-message="m_1"]')).toHaveLength(1);
    expect(r.container.querySelector('#convo')!.textContent!.match(/also this/g)).toHaveLength(1);
    expect(r.container.querySelector('#convo')!.textContent).not.toContain('delivered to turn');

    // Turn 1 ends, the queued result runs as turn 2, and a third turn finishes: still only in turn 1.
    // GET /turns returns started turns newest first (LiveDataSource reverses them to oldest first).
    svc.s.turns = [
      { id: 't_3', session: 's1', number: 3, agent: 'claude', state: 'completed', asked: '2026-12-23T10:00:35Z', started: '2026-12-23T10:00:36Z', started_seq: 110, ended: '2026-12-23T10:00:45Z', prompt: 'follow up' },
      { ...queuedResult, state: 'completed', started: '2026-12-23T10:00:21Z', started_seq: 105, ended: '2026-12-23T10:00:30Z' },
      { ...svc.s.turns[0], state: 'completed', ended: '2026-12-23T10:00:20Z' },
    ];
    svc.push({ kind: 'turn.ended', turn: 't_1', job_session: 's1', state: 'completed' });
    svc.push({ kind: 'turn.started', session: 's1', turn: 't_3', text: 'follow up', agent: 'claude' });
    svc.push({ kind: 'turn.ended', turn: 't_3', job_session: 's1', state: 'completed' });
    await pass(1000);
    expect(r.container.querySelector('.tb.pending')).toBeNull();
    expect(r.container.querySelectorAll('.m-steer[data-message="m_1"]')).toHaveLength(1);
    expect(r.container.querySelector('#convo')!.textContent!.match(/also this/g)).toHaveLength(1);

    // Fresh load (reload): same state, one copy in turn 1 only.
    r.unmount();
    const fresh = await open();
    expect(fresh.container.querySelector('.tb.pending')).toBeNull();
    expect(fresh.container.querySelectorAll('.m-steer[data-message="m_1"]')).toHaveLength(1);
    expect(fresh.container.querySelector('#convo')!.textContent!.match(/also this/g)).toHaveLength(1);
  });

  it('a steer delivered into an unselected working turn stays in that turn after it ends and later turns run', async () => {
    const t1: Row = { id: 't_1', session: 's1', number: 1, agent: 'claude', state: 'completed', asked: '2026-12-23T09:00:00Z', started: '2026-12-23T09:00:01Z', started_seq: 80, ended: '2026-12-23T09:00:10Z', prompt: 'first' };
    const t2: Row = { id: 't_2', session: 's1', number: 2, agent: 'claude', agent_id: 'a1', state: 'working', asked: '2026-12-23T10:00:00Z', started: '2026-12-23T10:00:01Z', started_seq: 90, prompt: 'second' };
    // Newest first, as GET /turns returns: LiveDataSource reverses to [t1, t2], so open() picks t_1.
    svc.s.turns = [t2, t1];
    svc.s.sent = { session: 's1', turn: 't_3', state: 'pending', message: 'm_1', steer: 'offered' };
    const r = await open(); // picks t_1; t_2 is working and unselected
    await send(r, 'also this');
    await pass(1000);
    expect(r.container.querySelectorAll('.tb.pending')).toHaveLength(1);

    const noteT2 = { kind: 'context.added', session: 's1', turn: 't_2', added: [{ kind: 'note', note: 1, message: 'm_1', text: 'also this', from: { kind: 'person' } }] };
    svc.s.eventsByTurn['t_2'] = [{ id: 'e_note2', seq: 101, time: '2026-12-23T10:00:10Z', ...noteT2 } as unknown as CockpitEvent];
    svc.push(noteT2);
    await pass(1000);
    expect(r.container.querySelector('.tb.pending')).toBeNull();
    expect(r.container.querySelectorAll('.m-steer[data-message="m_1"]')).toHaveLength(1);

    // Turn 2 ends and turn 3 runs: steer note stays visible inside turn 2.
    svc.s.turns = [
      { id: 't_4', session: 's1', number: 3, agent: 'claude', state: 'completed', asked: '2026-12-23T10:00:25Z', started: '2026-12-23T10:00:26Z', started_seq: 110, ended: '2026-12-23T10:00:30Z', prompt: 'third' },
      { ...t2, state: 'completed', ended: '2026-12-23T10:00:20Z' },
      t1,
    ];
    svc.push({ kind: 'turn.ended', turn: 't_2', job_session: 's1', state: 'completed' });
    svc.push({ kind: 'turn.started', session: 's1', turn: 't_4', text: 'third', agent: 'claude' });
    svc.push({ kind: 'turn.ended', turn: 't_4', job_session: 's1', state: 'completed' });
    await pass(1000);
    expect(r.container.querySelector('.tb.pending')).toBeNull();
    expect(r.container.querySelectorAll('.m-steer[data-message="m_1"]')).toHaveLength(1);
    expect(r.container.querySelector('#convo')!.textContent!.match(/also this/g)).toHaveLength(1);
  });

  it('when polled with the stream down, delivery moves the message into its turn without resurrecting its queued turn', async () => {
    svc.s.eventsDown = true;
    svc.s.turns = [
      working(),
      { id: 't_2', session: 's1', number: 2, agent: 'claude', state: 'submitted', asked: '2026-12-23T10:00:02Z', message: 'm_1', prompt: 'also this' },
    ];
    const r = await open();
    await send(r, 'also this');
    await pass(1000);
    expect(r.container.querySelectorAll('.tb.pending')).toHaveLength(1);
    expect(r.container.querySelector('.m-steer')).toBeNull();

    // Server delivers m_1 into t_1 while GET /turns still lists t_2 as submitted.
    svc.s.eventsByTurn['t_1'] = [{ id: 'e_polled', seq: 101, time: '2026-12-23T10:00:10Z', ...NOTE } as unknown as CockpitEvent];
    svc.s.message = { id: 'm_1', session: 's1', state: 'delivered', delivered_to: 't_1', steer: 'offered' };
    await pass(4000);
    expect(r.container.querySelector('.tb.pending')).toBeNull();
    expect(r.container.querySelectorAll('.m-steer[data-message="m_1"]')).toHaveLength(1);
    expect(r.container.querySelector('#convo')!.textContent!.match(/also this/g)).toHaveLength(1);
  });

  it("a given message's turn leaves the queue, though the list still has it queued", async () => {
    svc.s.turns = [working(), { id: 't_2', session: 's1', number: 2, agent: 'claude', state: 'submitted', asked: '2026-12-23T10:00:00Z', message: 'm_1', prompt: 'the noted words', origin: { kind: 'asked' } }];
    const r = await open();
    expect(r.container.textContent).toContain('the noted words');
    svc.push(NOTE);
    await pass(1000);
    expect(svc.n('/turns')).toBe(1);
    expect(r.container.textContent).not.toContain('the noted words');
  });

  it('turn.taken: a turn that waits for its copy shows working, not waiting for a runner', async () => {
    const r = await open();
    svc.s.sent = { session: 's1', turn: 't_2', state: 'submitted', message: 'm_1' };
    svc.s.turns = [...svc.s.turns, { id: 't_2', session: 's1', number: 2, agent: 'claude', state: 'submitted', asked: '2026-12-23T10:00:00Z', prompt: 'make a copy' }];
    await send(r, 'make a copy');
    await pass(8000);
    const convo = () => r.container.querySelector('#convo')!.textContent!;
    expect(convo()).toContain('waiting for a runner');
    svc.zero();
    // As GET /turns has it: working, with no start yet.
    svc.s.turns = [svc.s.turns[0], { ...svc.s.turns[1], state: 'working' }];
    svc.push({ kind: 'turn.taken', turn: 't_2', job_session: 's1' });
    await pass(1000);
    expect(convo()).not.toContain('waiting for a runner');
    expect(convo()).toContain('make a copy');
    expect(convo()).not.toMatch(/NaN|Invalid/);
    expect({ ...counts(), sessions: svc.n('/sessions') }).toEqual({ '/turns': 1, sessions: 1 });
  });

  it('a queued turn says its start time until it passes, with no read', async () => {
    svc.s.turns = [
      ...svc.s.turns,
      { id: 't_2', session: 's1', number: 2, agent: 'claude', state: 'submitted', asked: '2026-12-23T10:00:00Z', not_before: '2026-12-23T10:00:30Z', prompt: 'later', origin: { kind: 'retry' } },
    ];
    const r = await open();
    expect(r.container.querySelector('#convo')!.textContent).toContain('retrying at');
    await pass(40_000);
    expect(r.container.querySelector('#convo')!.textContent).not.toContain('retrying at');
    expect(svc.n('/turns')).toBe(0);
  });
});

// The service writes no event when a runner starts or stops finishing.
describe('a turn that waits for a runner that finishes its turns first', () => {
  const WHY = 'The runner of build-box is being replaced: new turns start when its running turns end (1 still running).';
  const held = (over: Record<string, unknown> = {}): Row => ({ id: 't_2', session: 's1', number: 2, agent: 'claude', state: 'submitted', asked: '2026-12-23T10:00:00Z', prompt: 'next', ...over });

  it('says so, and stops saying so, within a minute and with no reload', async () => {
    const [done] = svc.s.turns;
    svc.s.turns = [done, held()];
    const r = await open();
    const words = () => r.container.querySelector('#convo .tb.pending .tb-state')!.textContent;
    expect(words()).toBe('submitted · waiting for a runner');
    svc.s.turns = [done, held({ wait_reason: 'runner_finishing', wait_why: WHY })];
    await pass(QUEUE_SLOW_MS + 1000, 5000);
    expect(words()).toBe(WHY);
    svc.s.turns = [done, held()];
    await pass(QUEUE_SLOW_MS + 1000, 5000);
    expect(words()).toBe('submitted · waiting for a runner');
  });

  it('with no turn waiting, the turns are not read by the minute', async () => {
    await open();
    await pass(3 * QUEUE_SLOW_MS, 5000);
    expect(svc.n('/turns')).toBe(0);
  });
});

describe('the lists follow events only only on a stream that is up', () => {
  const quiet = { '/turns': 0 };
  const polled = (least: number) => {
    for (const k of LISTS) expect(svc.n(k), k).toBeGreaterThanOrEqual(least);
  };

  it('with the stream alone down, polls; with it back, stops', async () => {
    await open();
    svc.s.eventsDown = true;
    svc.drop();
    await pass(20_000);
    polled(8);
    expect(svc.streams.size).toBe(0);
    svc.s.eventsDown = false;
    await pass(40_000);
    expect(svc.streams.size).toBe(1);
    svc.zero();
    await pass(20_000);
    expect(counts()).toEqual(quiet);
  });

  it('on Machines: down, polls; back, stops', async () => {
    window.history.replaceState(null, '', '/machines');
    await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 't' })} queue={new TurnsClient(BASE, 't')} />);
    await pass(5000);
    expect(svc.streams.size).toBe(1);
    svc.s.eventsDown = true;
    svc.drop();
    svc.zero();
    await pass(20_000);
    expect(svc.n('/turns')).toBeGreaterThanOrEqual(8);
    svc.s.eventsDown = false;
    await pass(40_000);
    expect(svc.streams.size).toBe(1);
    svc.zero();
    await pass(20_000);
    expect(counts()).toEqual(quiet);
  });
});

describe("a failed read of a session's turns", () => {
  const twoAtWork = () => {
    svc.s.others = ['s2'];
    svc.s.turns = ['s1', 's2'].map((session, i) => ({ id: `t_${i + 1}`, session, number: 1, agent: 'claude', state: 'working', asked: '2026-12-23T10:00:00Z', started: '2026-12-23T10:00:00Z', started_seq: 90 + i }));
  };
  const end = (id: string, session: string) => svc.push({ kind: 'turn.ended', turn: id, job_session: session, state: 'completed' });

  it('is tried again for the session on screen, though another session has a retry due', async () => {
    twoAtWork();
    const r = await open();
    svc.s.failSessions = ['s1', 's2'];
    end('t_1', 's1');
    await pass(100, 100);
    expect(svc.n('/turns of s1')).toBe(1);
    svc.s.failSessions = ['s1'];
    await act(async () => (r.container.querySelector('#sessions [data-session="s2"]') as HTMLElement).click());
    await pass(300, 100);
    expect(r.container.querySelector('#convo')?.getAttribute('data-session')).toBe('s2');
    svc.s.failSessions = ['s1', 's2'];
    svc.zero();
    end('t_2', 's2');
    await pass(100, 100);
    expect(svc.n('/turns of s2')).toBe(1);
    svc.s.failSessions = [];
    svc.s.turns[1].state = 'completed';
    await pass(4000);
    expect(svc.n('/turns of s2')).toBe(2);
    expect(r.container.querySelector('#convo .tb .tb-state')).toBeNull();
  });

  it.each([
    ['and another event waiting for it', 2],
    ['alone', 1],
  ])('that comes after the app is gone, %s, reads nothing more', async (_what, events) => {
    twoAtWork();
    const r = await open();
    svc.s.holdSessions = true;
    svc.s.failSessions = ['s1'];
    for (let i = 0; i < events; i++) end('t_1', 's1');
    await pass(100, 100);
    expect(svc.n('/turns of s1')).toBe(1);
    r.unmount();
    svc.release();
    await pass(10_000);
    expect(svc.n('/turns of s1')).toBe(1);
  });
});

describe('the table', () => {
  it("a browser signed in or out changes its key's sign-ins, and what ends with that key", () => {
    for (const kind of ['signin.created', 'signin.ended']) expect(listsOf({ kind } as CockpitEvent), kind).toEqual(['signins', 'ends']);
    // A sign-in that ends with its key has no event of its own.
    expect(listsOf({ kind: 'key.revoked' } as CockpitEvent)).toContain('signins');
  });

  it('turn.taken changes the turns, the sent messages and the busy counts', () => {
    expect(listsOf({ kind: 'turn.taken' } as CockpitEvent)).toEqual(['turns', 'sent', 'busy', 'ends']);
  });
});

describe('the app opened on Machines', () => {
  async function openMachines(at = '/machines') {
    window.history.replaceState(null, '', at);
    const r = await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 't' })} queue={new TurnsClient(BASE, 't')} />);
    await pass(5000);
    expect(r.container.querySelector('#convo')).toBeNull();
    svc.zero();
    return r;
  }

  it('holds the stream and does not poll', async () => {
    await openMachines();
    expect(svc.streams.size).toBe(1);
    await pass(20_000);
    expect(counts()).toEqual({ '/turns': 0 });
    svc.push({ kind: 'turn.asked', turn: 't_2', job_session: 's1' });
    await pass(1000);
    expect(svc.n('/turns')).toBe(1);
  });

  const machineRow = (r: Rendered, id: string) => r.container.querySelector(`[aria-label="Machines"] [data-runner="${id}"]`);

  it('idle, reads the machines only once a minute, for what has no event', async () => {
    await openMachines();
    await pass(RUNNERS_SLOW_MS - 10_000);
    expect(svc.n('/runners')).toBe(0);
    await pass(250_000, 5000);
    expect(svc.n('/runners')).toBeGreaterThanOrEqual(4);
    expect(svc.n('/runners')).toBeLessThanOrEqual(5);
  });

  it.each([...[...RUNNER_KINDS, ...PAGE_KINDS].map((k) => [k, { runner: 'con_b' }] as const), ...['turn.asked', 'turn.taken', 'turn.ended'].map((k) => [k, { turn: 't_2', job_session: 's1' }] as const)])(
    '%s reads the machines once, within a second',
    async (kind, fields) => {
      await openMachines();
      svc.push({ kind, ...fields });
      await pass(1000);
      expect(svc.n('/runners')).toBe(1);
      await pass(20_000);
      expect(svc.n('/runners')).toBe(1);
    }
  );

  it('a waiting message the running turn took as a note reads the busy and waiting counts', async () => {
    await openMachines();
    svc.push({ kind: 'context.added', session: 's1', turn: 't_1', added: [{ kind: 'note', note: 1, message: 'm_1', text: 'x' }] });
    await pass(1000);
    expect(svc.n('/runners')).toBe(1);
  });

  it('a cut stream goes back to polling the machines; with it back, stops', async () => {
    await openMachines();
    svc.s.eventsDown = true;
    svc.drop();
    await pass(21_000);
    expect(svc.n('/runners')).toBeGreaterThanOrEqual(6);
    svc.s.eventsDown = false;
    await pass(40_000);
    expect(svc.streams.size).toBe(1);
    svc.zero();
    await pass(20_000);
    expect(svc.n('/runners')).toBe(0);
  });

  it('a reconnect reads the machines once', async () => {
    await openMachines();
    svc.drop();
    await pass(2500);
    expect(svc.streams.size).toBe(1);
    expect(svc.n('/runners')).toBe(1);
  });

  it('a machine that goes silent stays listed, offline; one that comes back is said to be fine with no event', async () => {
    const r = await openMachines();
    expect(machineRow(r, 'con_b')!.querySelector('[data-state]')).toBeNull();
    const seen = new Date().toISOString();
    await pass(70_000, 5000);
    svc.s.runners = [machine('con_a'), machine('con_b', { online: false, last_seen: seen })];
    svc.push({ kind: 'runner.gone', runner: 'con_b' });
    await pass(1000);
    expect(machineRow(r, 'con_b')!.querySelector('[data-state="offline"]')).not.toBeNull();
    expect(machineRow(r, 'con_b')!.querySelector('[data-state]')!.getAttribute('aria-label')).toContain('1 min ago');
    svc.s.runners = [machine('con_a'), machine('con_b')];
    await pass(RUNNERS_SLOW_MS + 1000, 5000);
    expect(machineRow(r, 'con_b')!.querySelector('[data-state]')).toBeNull();
  });

  it('a machine that is finishing says so within a minute, and stops when it no longer is', async () => {
    const r = await openMachines();
    const line = () => machineRow(r, 'con_b')!.querySelector('.row-line')?.textContent;
    expect(line()).toBeUndefined();
    svc.s.runners = [machine('con_a'), machine('con_b', { finishing: { turns: 1 } })];
    await pass(RUNNERS_SLOW_MS + 1000, 5000);
    expect(line()).toBe('finishing · 1 turn left');
    svc.s.runners = [machine('con_a'), machine('con_b')];
    await pass(RUNNERS_SLOW_MS + 1000, 5000);
    expect(line()).toBeUndefined();
  });

  it('a machine that goes silent shows though the first read after its event fails', async () => {
    const r = await openMachines();
    svc.s.failRunners = true;
    svc.push({ kind: 'runner.gone', runner: 'con_b' });
    await pass(1000);
    expect(machineRow(r, 'con_b')).not.toBeNull();
    svc.s.failRunners = false;
    svc.s.runners = [machine('con_a'), machine('con_b', { online: false })];
    await pass(5000);
    expect(machineRow(r, 'con_b')!.querySelector('[data-state="offline"]')).not.toBeNull();
  });

  it('a machine that asks for work but stopped reporting its CLIs shows so within a minute', async () => {
    const r = await openMachines();
    await click(machineRow(r, 'con_a'));
    svc.s.runners = [machine('con_a', { harnesses: [{ name: 'claude', found: true, login: 'unknown', reason: 'stale' }] })];
    await pass(RUNNERS_SLOW_MS + 1000, 5000);
    expect(r.container.querySelector('.rn-harnesses [data-harness="claude"]')!.textContent).toContain('unknown · stale');
  });

  it('a machine that asks to join shows within a minute, and at once on coming back to the window', async () => {
    const r = await openMachines();
    const ask = (id: string) => ({ id, name: id, labels: [], asked: new Date().toISOString(), expires: new Date(Date.now() + 900_000).toISOString() });
    svc.s.pending = [ask('lgn_1')];
    await pass(RUNNERS_SLOW_MS + 1000, 5000);
    expect(r.container.querySelector('[data-pending="lgn_1"]')).not.toBeNull();
    svc.s.pending = [ask('lgn_1'), ask('lgn_2')];
    act(() => void window.dispatchEvent(new Event('focus')));
    await pass(500);
    expect(r.container.querySelector('[data-pending="lgn_2"]')).not.toBeNull();
  });

  // A turn queued in a session made after the last read of the session list.
  const newSession = () => {
    svc.s.others = ['s9'];
    svc.s.turns = [...svc.s.turns, { id: 't_9', session: 's9', number: 1, agent: 'claude', state: 'submitted', asked: '2026-12-23T10:00:00Z' }];
  };
  const queued = (r: Rendered) => [...r.container.querySelectorAll('.rn-prompt')].map((x) => x.textContent);

  it('with the stream down, a new session has its title in the queue', async () => {
    const r = await openMachines('/machines#queue');
    svc.s.eventsDown = true;
    svc.drop();
    newSession();
    await pass(SESSIONS_POLL_MS + 3000);
    expect(queued(r)).toEqual(['Session s9']);
    svc.s.eventsDown = false;
    await pass(40_000);
    expect(svc.streams.size).toBe(1);
    svc.zero();
    await pass(20_000);
    expect(svc.n('/sessions')).toBe(0);
  });
});

describe('the machines, off the Machines page', () => {
  it('an idle page reads none in five minutes', async () => {
    await open();
    await pass(300_000, 5000);
    expect(svc.n('/runners')).toBe(0);
  });

  it('runner.back reads them at once', async () => {
    svc.s.runners = [machine('con_a'), machine('con_b', { online: false })];
    await open();
    svc.push({ kind: 'runner.back', runner: 'con_b' });
    await pass(1000);
    expect(svc.n('/runners')).toBe(1);
  });

  // A short silence may get no runner.back.
  it('a turn that starts reads none; runner.gone reads them once, then once a minute until it is back', async () => {
    await open();
    svc.push({ kind: 'turn.taken', turn: 't_2', job_session: 's1' });
    await pass(1000);
    expect(svc.n('/runners')).toBe(0);
    svc.s.runners = [machine('con_a'), machine('con_b', { online: false })];
    svc.push({ kind: 'runner.gone', runner: 'con_b' });
    await pass(1000);
    expect(svc.n('/runners')).toBe(1);
    svc.s.runners = [machine('con_a'), machine('con_b')];
    await pass(RUNNERS_SLOW_MS + 1000, 5000);
    expect(svc.n('/runners')).toBe(2);
    await pass(180_000, 5000);
    expect(svc.n('/runners')).toBe(2);
  });
});

describe('the AgentBus card on a page that holds no stream', () => {
  const down = (r: Rendered) => r.container.querySelector('.bc-down');
  const address = (r: Rendered) => r.container.querySelector('.bc-addr')?.textContent;
  async function openAt(path: string) {
    window.history.replaceState(null, '', path);
    const r = await render(
      <App dataSource={new LiveDataSource({ baseUrl: BASE, token: 't' })} queue={new TurnsClient(BASE, 't')} sourceLabel={BASE} />
    );
    await pass(3000);
    return r;
  }

  it.each(['/tools', '/models'])('%s shows the address, not disconnected', async (path) => {
    const r = await openAt(path);
    expect(window.location.pathname).toBe(path);
    expect(r.container.querySelector('#convo')).toBeNull();
    expect(svc.streams.size).toBe(0);
    expect(down(r)).toBeNull();
    expect(address(r)).toBe(BASE);
  });

  it('a drop on Agents is said there, and not on Tools, which lets the stream go', async () => {
    const r = await openAt('/agents');
    expect(svc.streams.size).toBe(1);
    expect(down(r)).toBeNull();
    svc.s.eventsDown = true;
    await act(async () => svc.drop());
    await pass(1000);
    expect(down(r)?.textContent).toBe('Disconnected · reconnecting…');
    await act(async () => {
      window.history.pushState(null, '', '/tools');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await flush();
    expect(window.location.pathname).toBe('/tools');
    expect(down(r)).toBeNull();
    expect(address(r)).toBe(BASE);
  });
});

// What read GET /sessions every 2 s: not a timer, the stream. Every event of
// a running turn, a tool call as much as its end, read the whole list again.
describe('GET /sessions while a turn runs', () => {
  it('a recorded turn, at its own pace, reads the list at its start and end, not at each call', async () => {
    const events = recorded
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as CockpitEvent)
      .filter((e) => e.session === 'rec-tools');
    await open();
    let at = Date.parse(events[0].time);
    const from = at;
    for (const e of events) {
      const t = Date.parse(e.time);
      if (t > at) await pass(t - at, 250);
      at = Math.max(at, t);
      const { seq: _s, ...rest } = e;
      svc.push({ ...rest, session: 's1', turn: 't_9' });
    }
    await pass(1000);
    const starts = events.filter((e) => e.kind === 'turn.started' || e.kind === 'turn.completed').length;
    console.info(`${events.length} events in ${Math.round((at - from) / 1000)} s: ${svc.n('/sessions')} reads of /sessions, ${starts} of them starts and ends`);
    expect(svc.n('/sessions')).toBeLessThanOrEqual(starts);
  });
});
