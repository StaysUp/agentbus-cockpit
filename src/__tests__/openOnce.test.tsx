// @vitest-environment jsdom
// Opening a session draws it once, in its final layout, in place of the one
// before it, which stays until then (issue 283). Every
// answer of the service comes on its own later turn of the event loop, as over
// a network, and each state of the page between them is one drawing. Counted
// in drawings, never in time.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, SLOW_OPEN_MS, TEXT_WAIT_MS } from '../App';
import { NARROW_QUERY } from '../columns';
import { LiveDataSource } from '../data/LiveDataSource';
import { TurnsClient } from '../data/jobs';
import { CockpitEvent } from '../types';
import { click, flush, flushTurns, nextTurn, render, unmountAll } from './helpers';
import { OpenService, openService } from './openService';

const BASE = 'http://cockpit.test';

// How many turns of the loop an answer takes; a path held is not answered
// until it is let go.
type Lag = (path: string, params: URLSearchParams) => number | Promise<void>;
// What a write answers, when it is not the usual 202.
type Answer = (path: string) => undefined | [number, unknown] | Promise<undefined | [number, unknown]>;

function serve(svc: OpenService, lag: Lag, answer: Answer = () => undefined) {
  const enc = new TextEncoder();
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  const reads: string[] = [];
  // Every write: its method, path and body.
  const writes: string[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === '/api/v0/events')
      return new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            streams.push(c);
            init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
          },
        }),
        { status: 200 }
      );
    if (init?.method && init.method !== 'GET') {
      writes.push(`${init.method} ${url.pathname.replace('/api/v0/', '')} ${init.body ?? ''}`);
      const [status, body] = (await answer(url.pathname.replace('/api/v0/', ''))) ?? [202, { session: 'short', turn: 'short-9', state: 'submitted', event: 'e1' }];
      return new Response(JSON.stringify(body), { status });
    }
    reads.push(`${url.pathname.replace('/api/v0/', '')}${url.searchParams.get('session') ? `?session=${url.searchParams.get('session')}` : ''}`);
    const wait = lag(url.pathname, url.searchParams);
    if (typeof wait === 'number') for (let i = 0; i < wait; i++) await new Promise<void>((r) => nextTurn(r));
    else await wait;
    const [status, body] = svc.get(url.pathname, url.searchParams);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  });
  const push = (e: Partial<CockpitEvent> & { kind: string }) =>
    act(async () => {
      const full = svc.event(e);
      for (const c of streams) c.enqueue(enc.encode(`data: ${JSON.stringify(full)}\n\n`));
    });
  // The stream drops, and is back: the session on screen is read again whole.
  const reconnect = async () => {
    await act(async () => streams.splice(0).forEach((c) => c.close()));
    for (let i = 0; i < 10 && streams.length === 0; i++) {
      await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
      await flush();
    }
    await push({ kind: 'on.removed', session: '' });
  };
  return { reads, writes, push, reconnect };
}

// What the conversation and the right panel show, in a few words.
function says(c: HTMLElement): string {
  const convo = c.querySelector('#convo');
  if (!convo) return c.querySelector('.loading') ? 'page: Loading' : 'nothing';
  const q = (s: string) => convo.querySelector(s);
  const out: string[] = [];
  const id = (convo as HTMLElement).dataset.session;
  out.push(id ?? (q('.loading') ? 'Loading' : (q('.empty')?.textContent ?? 'empty')));
  if (id) {
    const turns = [...convo.querySelectorAll('.tb:not(.pending)')];
    out.push(`${turns.length} turns, ${turns.filter((t) => t.querySelector('.bubble')?.textContent).length} with text`);
    out.push(`agent ${q('.c-agent-name')?.textContent}${q('.c-agent .st, .c-agent svg') ? ' !' : ''}`);
    const pend = [...convo.querySelectorAll('.tb.pending .bubble')].map((b) => b.textContent);
    if (pend.length) out.push(`queued: ${pend.join()}`);
    if (q('.m-live')) out.push(`live: ${q('.m-live')!.textContent}`);
    if (q('.archived-note')) out.push('archive note');
    if (q('.go')) out.push(q('.go')!.textContent!);
  }
  const panel = c.querySelector('.panel-slot:not([hidden]) #right');
  if (panel) out.push(`panel: ${panel.textContent!.slice(0, 40)}`);
  return out.join(' | ');
}

// Every state of the conversation and the panel while run goes on and after,
// until nothing is left to come: one entry per drawing that differs.
async function drawings(c: HTMLElement, run: () => Promise<void>, turns = 60): Promise<string[]> {
  const html = () => (c.querySelector('#convo')?.outerHTML ?? c.innerHTML) + (c.querySelector('.panel-slot:not([hidden])')?.outerHTML ?? '');
  const out: string[] = [];
  let last = html();
  const note = () => {
    if (html() === last) return;
    last = html();
    out.push(says(c));
  };
  await run();
  note();
  for (let i = 0; i < turns; i++) {
    await flush();
    note();
  }
  return out;
}

const row = (c: HTMLElement, id: string) => c.querySelector(`#sessions [data-session="${id}"]`);
const pick = (c: HTMLElement, id: string) => click(row(c, id));

async function open(svc = openService(), lag: Lag = () => 3, props: Partial<React.ComponentProps<typeof App>> = {}, answer?: Answer) {
  const s = serve(svc, lag, answer);
  const app = await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 't' })} queue={new TurnsClient(BASE, 't')} {...props} />);
  const c = app.container;
  const seen = [says(c), ...(await drawings(c, async () => {}))];
  if (!row(c, 'old')) await click([...c.querySelectorAll('#sessions button')].find((b) => /archived/i.test(b.textContent!)));
  return { ...s, c, svc, seen };
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Answers held until let go, for the paths that match.
function gate(match: (path: string, params: URLSearchParams) => boolean) {
  let go: () => void = () => {};
  const held = new Promise<void>((r) => (go = r));
  const lag: Lag = (p, q) => (match(p, q) ? held : 3);
  return { lag, letGo: () => act(async () => go()) };
}
const turnsOf = (id: string) => (p: string, q: URLSearchParams) => p === '/api/v0/turns' && q.get('session') === id;

const SHORT = `short | 3 turns, 3 with text | agent Builder ! | Send`;

// A browser tells which turns are near the view; jsdom has no layout, so none
// is, and only the newest turns' texts are read.
class NoneNear {
  observe() {}
  disconnect() {}
}

const LONG_ONE = `long | 50 turns, 21 with text | agent Builder ! | Send`;
const BUSY = expect.stringMatching(/^busy \| 3 turns, 3 with text \| agent Builder ! \| queued: message busy-4 \| live: waiting on the model.* \| Send$/);
const OLD = 'old | 2 turns, 2 with text | agent Builder ! | archive note | Send';
const marked = (c: HTMLElement) => (c.querySelector('#sessions .sess.on') as HTMLElement | null)?.dataset.session;
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const type = (box: Element | null, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value')!.set!.call(box, text);
    box!.dispatchEvent(new Event('input', { bubbles: true }));
  });
const button = (c: ParentNode, name: string) => [...c.querySelectorAll('button')].find((b) => b.textContent!.trim().startsWith(name));

describe('a session is drawn once as it opens', () => {
  beforeEach(() => vi.stubGlobal('IntersectionObserver', NoneNear));

  it('a fresh page: the conversation says it loads, then the session is drawn whole', async () => {
    const { seen } = await open();
    expect(seen).toEqual(['Loading', SHORT]);
  });

  it('a first open: the row is marked at once, and the session is drawn once, whole', async () => {
    const { c } = await open();
    const before = c.querySelector('#convo')!.outerHTML;
    await pick(c, 'long');
    expect(marked(c)).toBe('long');
    expect(c.querySelector('#convo')!.outerHTML).toBe(before);
    expect(await drawings(c, async () => {})).toEqual([LONG_ONE]);
    expect(await drawings(c, () => pick(c, 'busy'))).toEqual([BUSY]);
    expect(await drawings(c, () => pick(c, 'old'))).toEqual([OLD]);
  });

  it('a slow open: the session on screen gives way to the loading line at the limit, not before', async () => {
    const g = gate(turnsOf('long'));
    const { c } = await open(undefined, g.lag);
    expect(await drawings(c, () => pick(c, 'long'))).toEqual([]);
    expect(await drawings(c, () => pass(SLOW_OPEN_MS - 1))).toEqual([]);
    expect(await drawings(c, () => pass(1))).toEqual(['Loading']);
    expect(await drawings(c, g.letGo)).toEqual([LONG_ONE]);
  });

  it('with the panel open, the header, the chat and the panel change in one drawing', async () => {
    const { c } = await open();
    await click(c.querySelector('#convo .tb'));
    await flushTurns(20);
    expect(c.querySelector('#p-head')!.textContent).toContain('Turn 1 of 3');
    const seen = await drawings(c, () => pick(c, 'long'));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain(`${LONG_ONE} | panel: SessionSession3000 turns`);
  });

  it('a return is an open like any other: one drawing, after its read', async () => {
    const { c, reads } = await open();
    await drawings(c, () => pick(c, 'old'));
    await drawings(c, () => pick(c, 'long'));
    reads.length = 0;
    await pick(c, 'short');
    expect(says(c)).toBe(LONG_ONE);
    expect(await drawings(c, async () => {})).toEqual([SHORT]);
    expect(reads).toContain('turns?session=short');
    reads.length = 0;
    expect(await drawings(c, () => pick(c, 'old'))).toEqual([OLD]);
    expect(reads).toContain('sessions/old/events');
  });

  it('a return to one that has changed since shows it as it is now', async () => {
    const { c, svc, push } = await open();
    await drawings(c, () => pick(c, 'long'));
    svc.turns.short.push({ ...svc.turns.short[2], id: 'short-4', number: 4, started_seq: 40 });
    await push({ kind: 'turn.ended', session: '', job_session: 'short', turn: 'short-4' });
    expect(await drawings(c, () => pick(c, 'short'))).toEqual([SHORT.replace('3 turns, 3', '4 turns, 4')]);
  });

  it('fast clicks: only the last one picked is drawn', async () => {
    const { c } = await open();
    const fast = async () => {
      await pick(c, 'long');
      await flushTurns(4);
      await pick(c, 'old');
      await flush();
      await pick(c, 'busy');
    };
    expect(await drawings(c, fast)).toEqual([BUSY]);
  });

  it('fast clicks A, B, C, with the read of B ending last: C stays', async () => {
    const g = gate(turnsOf('long'));
    const { c } = await open(undefined, g.lag);
    const fast = async () => {
      await pick(c, 'old');
      await pick(c, 'long');
      await pick(c, 'busy');
    };
    expect(await drawings(c, fast)).toEqual([BUSY]);
    expect(await drawings(c, g.letGo)).toEqual([]);
    expect(marked(c)).toBe('busy');
  });

  // Reads that never answer, one at a time. The first drawing waits for them
  // until the limit.
  it.each(['agents', 'secrets', 'runners', 'settings', 'turns'])('GET %s hanging: the session is drawn at the limit', async (path) => {
    const g = gate((p, q) => p === `/api/v0/${path}` && !q.get('session'));
    const { c, seen } = await open(undefined, g.lag);
    expect(seen).toEqual(['Loading']);
    expect(await drawings(c, () => pass(SLOW_OPEN_MS - 1))).toEqual([]);
    const at = await drawings(c, () => pass(1));
    expect(at).toEqual([expect.stringMatching(/^short \| 3 turns, 3 with text/)]);
    // It holds back no other session after that.
    expect(await drawings(c, () => pick(c, 'long'))).toEqual([expect.stringMatching(/^long \| 50 turns, 21 with text/)]);
  });

  it.each([
    ['the archive note', 'old', 'sessions/old/events', /^old \| 2 turns, 2 with text/],
    ['a queued message', 'busy', 'turns/busy-4', /^busy \| 3 turns, 3 with text/],
  ])('%s hanging: the session is drawn at the limit', async (_what, id, path, drawn) => {
    const g = gate((p, q) => p === `/api/v0/${path}` && (id !== 'old' || !q.get('turn')));
    const { c } = await open(undefined, g.lag);
    expect(await drawings(c, () => pick(c, id))).toEqual([]);
    expect(await drawings(c, () => pass(SLOW_OPEN_MS - 1))).toEqual([]);
    expect(await drawings(c, () => pass(1))).toEqual([expect.stringMatching(drawn)]);
  });

  it('text that comes after the limit: Loading, then the turns are drawn once, whole', async () => {
    const g = gate((p) => p === '/api/v0/turns/long-3000');
    const { c } = await open(undefined, g.lag);
    expect(await drawings(c, () => pick(c, 'long'))).toEqual([]);
    expect(await drawings(c, () => pass(SLOW_OPEN_MS))).toEqual(['Loading']);
    expect(await drawings(c, g.letGo)).toEqual([LONG_ONE]);
  });

  it.each([
    ['the text', 'turns/long-3000'],
    ['the events', 'sessions/long/events'],
  ])('%s of a turn hanging: Loading, then the session is drawn without it', async (_what, path) => {
    const g = gate((p) => p === `/api/v0/${path}`);
    const { c } = await open(undefined, g.lag);
    expect(await drawings(c, () => pick(c, 'long'))).toEqual([]);
    expect(await drawings(c, () => pass(TEXT_WAIT_MS - 1))).toEqual(['Loading']);
    expect(await drawings(c, () => pass(1))).toEqual([expect.stringMatching(/^long \| 50 turns, 20 with text/)]);
  });

  it('text that comes after the turns were drawn without it joins them', async () => {
    const g = gate((p) => p === '/api/v0/turns/long-3000');
    const { c } = await open(undefined, g.lag);
    await drawings(c, () => pick(c, 'long'));
    await drawings(c, () => pass(TEXT_WAIT_MS));
    expect(c.textContent).not.toContain('reply long-3000');
    await drawings(c, g.letGo);
    expect(c.querySelector('#convo')!.textContent).toContain('reply long-3000');
  });

  it('turns that come after the limit: Loading, then drawn, whatever else still hangs', async () => {
    const g = gate(turnsOf('old'));
    const never = new Promise<void>(() => {});
    const { c } = await open(undefined, (p, q) => (p === '/api/v0/sessions/old/events' && !q.get('turn') ? never : g.lag(p, q)));
    expect(await drawings(c, () => pick(c, 'old'))).toEqual([]);
    expect(await drawings(c, () => pass(SLOW_OPEN_MS))).toEqual(['Loading']);
    expect(await drawings(c, g.letGo)).toEqual([OLD.replace(' | archive note', '')]);
  });

  it('the session on screen being read again does not cut short the wait for the next', async () => {
    const g = gate(turnsOf('long'));
    let hold = false;
    const never = new Promise<void>(() => {});
    const { c, reads, reconnect } = await open(undefined, (p, q) => (hold && turnsOf('short')(p, q) ? never : g.lag(p, q)));
    await pass(SLOW_OPEN_MS);
    hold = true;
    reads.length = 0;
    await reconnect();
    expect(reads).toContain('turns?session=short');
    await pass(SLOW_OPEN_MS);
    expect(await drawings(c, () => pick(c, 'long'))).toEqual([]);
    expect(await drawings(c, g.letGo)).toEqual([LONG_ONE]);
  });

  it('the picked session leaves the list while it opens: the one on screen stays', async () => {
    const g = gate(turnsOf('long'));
    const { c, svc, push } = await open(undefined, g.lag);
    await drawings(c, () => pick(c, 'old'));
    const seen = await drawings(c, async () => {
      await pick(c, 'long');
      delete svc.turns.long;
      await push({ kind: 'session.renamed', session: 'short' });
    });
    expect(seen).toEqual([]);
    expect(marked(c)).toBe('old');
    expect(await drawings(c, () => pass(SLOW_OPEN_MS * 2))).toEqual([]);
  });

  it('a click back leaves the open panel and its turn as they are', async () => {
    const g = gate(turnsOf('long'));
    const { c } = await open(undefined, g.lag);
    await click(c.querySelectorAll('#convo .tb')[1]);
    await flushTurns(20);
    const panel = () => c.querySelector('.panel-slot')!.outerHTML;
    const before = panel();
    expect(before).toContain('Turn 2 of 3');
    const seen = await drawings(c, async () => {
      await pick(c, 'long');
      await pick(c, 'short');
    });
    expect(seen).toEqual([]);
    expect(panel()).toBe(before);
  });

  it('a click back on the session still on screen keeps it, and draws nothing', async () => {
    const g = gate(turnsOf('long'));
    const { c } = await open(undefined, g.lag);
    const seen = await drawings(c, async () => {
      await pick(c, 'long');
      await pick(c, 'short');
      await pass(SLOW_OPEN_MS * 2);
      await g.letGo();
    });
    expect(seen).toEqual([]);
    expect(marked(c)).toBe('short');
  });

  it('its queued message is read with the click, not after its turns', async () => {
    const g = gate(turnsOf('busy'));
    const { c, reads } = await open(undefined, g.lag);
    reads.length = 0;
    await drawings(c, () => pick(c, 'busy'));
    expect(reads).toEqual(expect.arrayContaining(['turns?session=busy', 'turns/busy-4?session=busy']));
  });

  it('an event that comes while it loads is in what is drawn', async () => {
    const g = gate(turnsOf('old'));
    const { c, svc, push } = await open(undefined, g.lag);
    await drawings(c, () => pick(c, 'old'));
    svc.turns.old.push({ ...svc.turns.old[1], id: 'old-3', number: 3, started_seq: 30 });
    await push({ kind: 'turn.ended', session: '', job_session: 'old', turn: 'old-3' });
    expect(await drawings(c, g.letGo)).toEqual([OLD.replace('2 turns, 2', '3 turns, 3')]);
  });

  it('a session that cannot be read says why, and Read again opens it', async () => {
    const svc = openService();
    const get = svc.get;
    let down = true;
    svc.get = (p, q) => (down && turnsOf('long')(p, q) ? [500, { error: 'the store is busy' }] : get(p, q));
    const { c } = await open(svc);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await drawings(c, () => pick(c, 'long'));
    expect(c.querySelector('#convo .form-error')!.textContent).toContain('the store is busy');
    down = false;
    expect(await drawings(c, () => click(c.querySelector('#convo .form-error button')))).toEqual(['Loading', LONG_ONE]);
  });

  it('Read again waits as a first open does: drawn once, with its archive note', async () => {
    const svc = openService();
    const get = svc.get;
    let down = true;
    svc.get = (p, q) => (down && turnsOf('old')(p, q) ? [500, { error: 'the store is busy' }] : get(p, q));
    const g = gate((p, q) => p === '/api/v0/sessions/old/events' && !q.get('turn'));
    const { c } = await open(svc, g.lag);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await drawings(c, () => pick(c, 'old'));
    await pass(SLOW_OPEN_MS);
    down = false;
    expect(await drawings(c, () => click(c.querySelector('#convo .form-error button')))).toEqual(['Loading']);
    expect(await drawings(c, g.letGo)).toEqual([OLD]);
  });

  it('a draft that gave way at the limit starts no second wait', async () => {
    const setup = { draft: 'd1', req: { agent: 'a_builder', folder: '/w/app' } };
    const g = gate(turnsOf('old'));
    const never = new Promise<void>(() => {});
    const { c } = await open(undefined, (p, q) => (p === '/api/v0/sessions/old/events' && !q.get('turn') ? never : g.lag(p, q)), {
      restored: [{ id: 'u1', title: 'a new session', text: 'hello', setup }],
    });
    await drawings(c, () => pick(c, 'old'));
    expect(await drawings(c, () => pass(SLOW_OPEN_MS))).toEqual(['Loading']);
    expect(await drawings(c, g.letGo)).toEqual([OLD.replace(' | archive note', '')]);
  });

  it('from the list of a narrow screen, the session left is not shown again', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === NARROW_QUERY, addEventListener() {}, removeEventListener() {} }));
    const { c } = await open();
    expect(c.querySelector('#app')!.getAttribute('data-column')).toBe('sessions');
    expect(await drawings(c, () => pick(c, 'long'))).toEqual(['Loading', LONG_ONE]);
    expect(c.querySelector('#app')!.getAttribute('data-column')).toBe('convo');
  });

  it('a new session not sent yet stays until the one picked is drawn, not the one under it', async () => {
    const setup = { draft: 'd1', req: { agent: 'a_builder', folder: '/w/app' } };
    const { c } = await open(undefined, undefined, { restored: [{ id: 'u1', title: 'a new session', text: 'hello', setup }] });
    expect(c.querySelector('#c-head')!.textContent).toContain('New session');
    await pick(c, 'long');
    expect(marked(c)).toBe('long');
    expect(c.querySelector('#c-head')!.textContent).toContain('New session');
    expect(await drawings(c, async () => {})).toEqual([LONG_ONE]);
  });

  it('a draft being left cannot send', async () => {
    const setup = { draft: 'd1', req: { agent: 'a_builder', folder: '/w/app' } };
    const g = gate(turnsOf('long'));
    const { c, writes } = await open(undefined, g.lag, { restored: [{ id: 'u1', title: 'a new session', text: 'hello', setup }] });
    expect(button(c.querySelector('#convo')!, 'Send')!.disabled).toBe(false);
    await pick(c, 'long');
    expect((c.querySelector('#input') as HTMLTextAreaElement).disabled).toBe(true);
    expect(button(c.querySelector('#convo')!, 'Send')!.disabled).toBe(true);
    await act(async () => void c.querySelector('#c-reply form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await drawings(c, g.letGo);
    expect(writes).toEqual([]);
    expect(says(c)).toBe(LONG_ONE);
  });

  it('a new session whose first read fails says why, and keeps what was typed', async () => {
    const setup = { draft: 'd1', req: { agent: 'a_builder', folder: '/w/app' } };
    const svc = openService();
    const get = svc.get;
    let down = true;
    svc.get = (p, q) => (down && turnsOf('fresh')(p, q) ? [500, { error: 'the store is busy' }] : get(p, q));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const answer: Answer = (p) => [p === 'sessions' ? 201 : 202, { session: 'fresh', turn: 'fresh-1', state: 'working' }];
    const { c, push } = await open(svc, undefined, { restored: [{ id: 'u1', title: 'a new session', text: 'hello', setup }] }, answer);
    await act(async () => void c.querySelector('#c-reply form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await flushTurns(5);
    await type(c.querySelector('#input'), 'typed after');
    svc.turns.fresh = [{ ...svc.turns.short[0], id: 'fresh-1', session: 'fresh' }];
    await drawings(c, () => push({ kind: 'session.registered', session: 'fresh' }));
    expect(c.querySelector('#convo .form-error')?.textContent).toContain('the store is busy');
    down = false;
    await drawings(c, () => click(c.querySelector('#convo .form-error button')));
    expect((c.querySelector('#convo') as HTMLElement).dataset.session).toBe('fresh');
    expect((c.querySelector('#input') as HTMLTextAreaElement).value).toBe('typed after');
  });

  it('a reload of the session on screen keeps the turns already read in the panel', async () => {
    let hold = false;
    const never = new Promise<void>(() => {});
    const { c, reads, reconnect } = await open(undefined, (_p, q) => (hold && q.get('turn') === 'short-2' ? never : 3));
    const show = async (n: number) => {
      await click(c.querySelectorAll('#convo .tb')[n - 1]);
      await flushTurns(20);
      return c.querySelector('.panel-slot #right')!.textContent;
    };
    const two = await show(2);
    await show(3);
    hold = true;
    reads.length = 0;
    await reconnect();
    await flushTurns(20);
    expect(reads).toContain('turns?session=short');
    expect(await show(2)).toBe(two);
  });
});

// long is picked and still being read; the one on screen is another.
describe('while the session on screen stays, what the person does is for that one', () => {
  async function between(on = 'short') {
    const g = gate(turnsOf('long'));
    const o = await open(undefined, g.lag);
    if (on !== 'short') await drawings(o.c, () => pick(o.c, on));
    await drawings(o.c, () => pick(o.c, 'long'));
    expect(marked(o.c)).toBe('long');
    expect((o.c.querySelector('#convo') as HTMLElement).dataset.session).toBe(on);
    return { ...o, ...g };
  }
  const drawn = async (c: HTMLElement, letGo: () => Promise<void>) => {
    await drawings(c, letGo);
    expect((c.querySelector('#convo') as HTMLElement).dataset.session).toBe('long');
  };

  it('a message goes to it, and shows in it alone', async () => {
    const { c, writes, letGo } = await between();
    await type(c.querySelector('#input'), 'for short');
    await act(async () => void c.querySelector('#c-reply form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await drawn(c, letGo);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/^POST turns /);
    expect(JSON.parse(writes[0].slice('POST turns '.length))).toMatchObject({ session: 'short', prompt: 'for short' });
    expect(c.querySelector('#convo')!.textContent).not.toContain('for short');
  });

  it('text not sent stays its own', async () => {
    const { c, writes, letGo } = await between();
    await type(c.querySelector('#input'), 'not sent');
    await drawn(c, letGo);
    expect((c.querySelector('#input') as HTMLTextAreaElement).value).toBe('');
    await drawings(c, () => pick(c, 'short'));
    expect((c.querySelector('#input') as HTMLTextAreaElement).value).toBe('not sent');
    expect(writes).toEqual([]);
  });

  it('Stop stops its turn, and Cancel its queued message', async () => {
    const { c, writes, letGo } = await between('busy');
    await click(c.querySelector('#convo .wait-stop'));
    await click(c.querySelector('#convo .pend-cancel'));
    await drawn(c, letGo);
    expect(writes.map((w) => w.trim())).toEqual(['POST turns/busy-3/stop', 'POST turns/busy-4/stop']);
  });

  const editQueued = async (typed = '') => {
    let stopped: () => void = () => {};
    const stop = new Promise<undefined>((done) => (stopped = () => done(undefined)));
    const { c } = await open(undefined, undefined, {}, (p) => (p.endsWith('/stop') ? stop : undefined));
    await drawings(c, () => pick(c, 'busy'));
    if (typed) await type(c.querySelector('#input'), typed);
    await click(c.querySelector('#convo .pend-edit'));
    await drawings(c, () => pick(c, 'long'));
    return { c, stopped: () => act(async () => stopped()) };
  };
  const box = (c: HTMLElement) => (c.querySelector('#input') as HTMLTextAreaElement).value;

  it('Edit on a queued message whose Stop answers after the switch: its text is in its own box', async () => {
    const { c, stopped } = await editQueued('half typed');
    await stopped();
    await flushTurns(10);
    expect(box(c)).toBe('');
    await drawings(c, () => pick(c, 'busy'));
    expect(box(c)).toBe('half typed\nmessage busy-4');
  });

  it('the same, with its session on screen again when Stop answers', async () => {
    const { c, stopped } = await editQueued();
    await drawings(c, () => pick(c, 'busy'));
    expect(box(c)).toBe('');
    await stopped();
    await flushTurns(10);
    expect(box(c)).toBe('message busy-4');
  });

  it('Archive archives it', async () => {
    const { c, writes, letGo } = await between();
    await click(c.querySelector('#convo .c-archive'));
    await flushTurns(20);
    await click(button(document.querySelector('.archive-ask')!, 'Archive'));
    await flushTurns(5);
    await drawn(c, letGo);
    expect(writes).toEqual(['PATCH sessions/short {"archived":true}']);
  });

  it('an Archive not confirmed goes with it', async () => {
    const { c, writes, letGo } = await between();
    await click(c.querySelector('#convo .c-archive'));
    await flushTurns(20);
    expect(document.querySelector('.archive-ask')).not.toBeNull();
    await drawn(c, letGo);
    expect(document.querySelector('.archive-ask')).toBeNull();
    expect(writes).toEqual([]);
  });

  it('a rename names it', async () => {
    const { c, writes, letGo } = await between();
    await click(c.querySelector('#convo .c-rename'));
    const box = c.querySelector('#convo .c-title-input input') as HTMLInputElement;
    await type(box, 'Short, renamed');
    await act(async () => void box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await flushTurns(5);
    await drawn(c, letGo);
    expect(writes).toEqual(['PATCH sessions/short {"title":"Short, renamed"}']);
    expect(c.querySelector('#c-head')!.textContent).toContain('The long one');
  });
});
