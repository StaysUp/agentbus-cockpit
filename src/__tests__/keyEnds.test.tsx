// @vitest-environment jsdom
// What ends with a key is said before it is ended, in the one dialog that ends
// one: Remove on an agent (/agents). The answers are held back here and given
// one at a time.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { SETTLE_MS } from '../data/listEvents';
import { LiveDataSource } from '../data/LiveDataSource';
import { click, factsOf, flushTurns, render, unmountAll } from './helpers';

const KEY = 'key_00000000000000aa';
const OTHER = 'key_00000000000000bb';
const AGENT = { id: 'a_0123456789abcdef', name: 'Planner', harness: 'claude', access: 'subscription', mode: 'copy', key_id: KEY };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const made = (ends: object = {}, goes_on: object = {}) => ({ ends: { keys: [], agents: [], automations: [], ons: [], ...ends }, goes_on: { turns: [], ons: [], ...goes_on } });

function service(keyIs: object) {
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  // Every read of what ends, oldest first, until it is answered.
  const waiting: ((r: Response) => void)[] = [];
  const deleted: string[] = [];
  // The browsers signed in with KEY.
  const signins: object[] = [];
  const read: string[] = [];
  let seq = 1;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname.replace('/api/v0', '');
    if (init.method === 'DELETE') {
      deleted.push(path);
      return new Response(null, { status: 204 });
    }
    read.push(path);
    if (path === '/version') return json({ version: 'dev' });
    if (path === '/sessions') return json({ store: 'st', seq: 1, sessions: [] });
    if (path === '/events') return new Response(new ReadableStream({ start: (c) => void streams.push(c) }));
    if (path === '/agents') return json({ agents: [AGENT] });
    if (path.endsWith('/signins')) return json({ signins });
    if (path === '/keys/me') return json({ id: OTHER, name: 'me', policy: {} });
    if (path === '/keys') return json({ keys: [{ id: KEY, name: 'ci', policy: {}, version: 1, inherits: [], ...keyIs }] });
    if (path.endsWith('/made')) return new Promise<Response>((answer) => waiting.push(answer));
    return json({ error: `no such API path: ${path}` }, 404);
  });
  return {
    waiting,
    signins,
    deleted,
    read,
    answer: async (r: Response) => {
      expect(waiting.length).toBe(1);
      await act(async () => waiting.shift()!(r));
      await flushTurns();
    },
    send: async (kind: string, more: object = {}) => {
      await act(async () => streams.forEach((c) => c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ id: `e${++seq}`, seq, kind, time: '2026-12-27T09:00:00Z', session: '', ...more })}\n\n`))));
      await flushTurns();
      await act(async () => void (await vi.advanceTimersByTimeAsync(SETTLE_MS)));
      await flushTurns();
    },
  };
}

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('the API keys page polls no sessions', async () => {
  const s = service({});
  window.history.replaceState(null, '', '/keys');
  await render(<App dataSource={new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' })} />);
  await flushTurns();
  const before = s.read.filter((p) => p === '/sessions').length;
  for (let i = 0; i < 4; i++) {
    await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
    await flushTurns();
  }
  expect(s.read.filter((p) => p === '/sessions').length).toBe(before);
});

it("a key's sign-ins follow the events: one made and one ended elsewhere", async () => {
  const s = service({ inherits: [OTHER] });
  window.history.replaceState(null, '', '/keys');
  const { container: c } = await render(<App dataSource={new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' })} />);
  await flushTurns();
  const shown = () => [...c.querySelectorAll('[data-signin] .row-name')].map((x) => x.textContent);
  expect(shown()).toEqual([]);
  s.signins.push({ id: 'si_00000000000000e1', key: KEY, label: 'cockpit, Chrome, Dec 28' });
  await s.send('signin.created', { key_id: KEY });
  expect(shown()).toEqual(['cockpit, Chrome, Dec 28']);
  s.signins.pop();
  await s.send('signin.ended', { key_id: KEY });
  expect(shown()).toEqual([]);
});

describe('Remove on an agent', () => {
  const gone = `/agents/${AGENT.id}`;
  async function open(s = service({})) {
    window.history.replaceState(null, '', '/agents');
    const { container: c } = await render(<App dataSource={new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' })} />);
    await flushTurns();
    // The stream's start has every list read once: not what is looked at here.
    await act(async () => void (await vi.advanceTimersByTimeAsync(SETTLE_MS)));
    await flushTurns();
    await click(c.querySelector(`[data-agent="${AGENT.id}"] .act-remove`));
    await flushTurns();
    const box = () => c.querySelector('.confirm')!;
    const go = () => box().querySelector<HTMLButtonElement>('.confirm-go')!;
    const all = (q: string) => [...box().querySelectorAll(q)].map((x) => x.textContent);
    return { s, c, box, go, stops: () => all('.form-warn'), facts: () => all('.key-ends > span'), error: () => all('.form-error')[0], loading: () => !!box().querySelector('.loading') };
  }

  it('waits while what ends is read, then says it and works', async () => {
    const { s, go, stops, loading, error } = await open();
    expect([loading(), go().disabled, go().textContent]).toEqual([true, true, 'Remove']);
    await click(go());
    expect(s.deleted).toEqual([]);
    await s.answer(json(made({ automations: ['gap_scan', 'tidy'] })));
    expect(stops()).toEqual(['This stops 2 automations: gap_scan, tidy.']);
    expect([loading(), go().disabled, go().textContent, error()]).toEqual([false, false, 'Remove', undefined]);
    await click(go());
    await flushTurns();
    expect(s.deleted).toEqual([gone]);
  });

  it('says why it could not be read, reads again, and never blocks', async () => {
    const { s, go, stops, loading, error, box } = await open();
    await s.answer(json({ error: 'the store is busy' }, 503));
    expect(error()).toBe('Could not read what ends with this key: the store is busy Read again');
    expect([loading(), go().disabled, go().textContent]).toEqual([false, false, 'Remove anyway']);
    await click([...box().querySelectorAll('.form-error button')][0]);
    // Read again is a read under way like the first.
    expect([loading(), go().disabled, go().textContent, error()]).toEqual([true, true, 'Remove', undefined]);
    await s.answer(json({ error: 'your key does not allow this' }, 403));
    expect(error()).toContain('your key does not allow this');
    expect(go().textContent).toBe('Remove anyway');
    await click([...box().querySelectorAll('.form-error button')][0]);
    await s.answer(json(made({ automations: ['gap_scan'] })));
    expect([error(), go().textContent]).toEqual([undefined, 'Remove']);
    expect(stops()).toEqual(['This stops 1 automation: gap_scan.']);
  });

  it('removes though what ends could not be read', async () => {
    const { s, go } = await open();
    await s.answer(json({ error: 'the store is busy' }, 503));
    await click(go());
    await flushTurns();
    expect(s.deleted).toEqual([gone]);
  });

  it('says what changed while it is open, and what it knew when the next read fails', async () => {
    const { s, go, stops, error } = await open();
    await s.answer(json(made({ automations: ['gap_scan'] })));
    await s.send('automation.added');
    await s.answer(json(made({ automations: ['gap_scan', 'tidy'] })));
    expect(stops()).toEqual(['This stops 2 automations: gap_scan, tidy.']);
    await s.send('automation.removed');
    await s.answer(json({ error: 'the store is busy' }, 503));
    expect(error()).toBe('Could not read again what ends with this key, so this is from before: the store is busy Read again');
    expect(stops()).toEqual(['This stops 2 automations: gap_scan, tidy.']);
    expect(go().textContent).toBe('Remove anyway');
  });

  it('reads again when a message of its joins the turn at work', async () => {
    const { s } = await open();
    await s.answer(json(made()));
    await s.send('context.added', { turn: 't_1', added: [{ kind: 'note', note: 1, message: 'm_1', text: 'x' }] });
    expect(s.waiting.length).toBe(1);
  });

  it.each(['on.registered', 'on.removed', 'key.created', 'key.revoked', 'signin.created', 'signin.ended', 'turn.asked', 'turn.ended'])('reads again after %s', async (kind) => {
    const { s } = await open();
    await s.answer(json(made()));
    await s.send(kind);
    expect(s.waiting.length).toBe(1);
  });

  it('says how many browsers are signed out with it, and nothing where none is', async () => {
    const { s, box } = await open();
    const out = () => factsOf(box()).get('Signs out')?.textContent;
    await s.answer(json(made({ signins: 0 })));
    expect(out()).toBeUndefined();
    await s.send('signin.created');
    await s.answer(json(made({ signins: 1 })));
    expect(out()).toBe('1 browser');
    await s.send('signin.created');
    await s.answer(json(made({ signins: 2 })));
    expect(out()).toBe('2 browsers');
  });

  it('says each thing that ends once, with no start of an automation beside it', async () => {
    const { s, facts, stops } = await open();
    const self = [{ id: AGENT.id, name: 'Planner', key_id: KEY }];
    const on = (id: string, automation?: string) => ({ id, event: 'timer', session: '', automation });
    await s.answer(json(made({ agents: self, automations: ['gap_scan'], ons: [on('on_1', 'gap_scan')] })));
    expect(stops()).toEqual(['This stops 1 automation: gap_scan.']);
    expect(facts()).toEqual([]);
    await s.send('on.registered');
    await s.answer(json(made({ agents: self, automations: ['gap_scan'], ons: [on('on_1', 'gap_scan'), on('on_2')] })));
    expect(facts()).toEqual(['Ends', '1 schedule or watch']);
    await s.send('on.registered');
    await s.answer(json(made({ keys: [{ id: OTHER, name: 'below' }], agents: [...self, { id: 'a_2', name: 'Scout', key_id: 'key_2' }], ons: [on('on_2'), on('on_3')] })));
    expect(facts()).toEqual(['Ends', `key below, ${OTHER}; agent Scout; 2 schedules or watches`]);
    expect(stops()).toEqual([]);
  });

  it('says which turns go on, and nothing where none is listed', async () => {
    const { s, box } = await open();
    const on = () => factsOf(box()).get('Goes on')?.textContent;
    await s.answer(json(made()));
    expect(on()).toBeUndefined();
    await s.send('turn.asked');
    await s.answer(json(made({}, { turns: [{ id: 't_0123456789abcdef', session: 's_1', state: 'working', asked: '2026-12-27T09:00:00Z' }] })));
    expect(on()).toBe('t_0123456789abcdef (working)');
  });
});

it('waits on an agent', async () => {
  const s = service({});
  window.history.replaceState(null, '', '/agents');
  const { container: c } = await render(<App dataSource={new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' })} />);
  await flushTurns();
  await click(c.querySelector(`[data-agent="${AGENT.id}"] .act-remove`));
  expect(s.waiting.length).toBe(1);
  expect(c.querySelector<HTMLButtonElement>('.confirm-go')!.disabled).toBe(true);
});
