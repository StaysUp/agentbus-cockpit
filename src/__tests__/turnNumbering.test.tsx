// @vitest-environment jsdom
// A turn gets its number when it starts. One that ended before that (its agent
// was not signed in, or it was canceled in the queue) is still listed, with no
// number: it takes no other turn's number and is not counted. The rows are the
// ones GET /api/v0/turns answers with, read through the live source.
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import { LiveDataSource } from '../data/LiveDataSource';
import { click, flushTurns, render, unmountAll, until } from './helpers';

const NOT_SIGNED_IN = "Claude Code isn't logged in on build-box. Run `claude auth login` there, or give this agent a key.";

// The time s seconds after noon.
const at = (s: number) => new Date(Date.UTC(2026, 11, 25, 12, 0, s)).toISOString();

type Fields = Record<string, unknown>;
const row = (id: string, asked: number, started_seq: number, fields: Fields) => ({
  id, session: 's1', agent: 'claude', folder: '/w', kind: 'turn', model: '', model_calls: 0, usage: null, cost_usd: null, cost_complete: false,
  asked: at(asked), started_seq, ...fields,
});
type Row = ReturnType<typeof row> & Fields;
// Ended before it started: the API sends no number and no started.
const unstarted = (id: string, asked: number, ended: number, fields: Fields): Row => row(id, asked, 0, { ended: at(ended), ...fields });
const started = (id: string, number: number, start: number, ended: number, fields: Fields = {}): Row =>
  row(id, start - 1, number * 10, { number, started: at(start), ended: at(ended), state: 'completed', exit_code: 0, model: 'claude-haiku-5-5', model_calls: 1, ...fields });

// A service holding one session of these turns, oldest first. As the real one
// does, a page holds limit turns that started, and those that never did come
// with the turns around them.
function service(turns: Row[]) {
  let seq = 9000;
  let stream: ReadableStreamDefaultController<Uint8Array>;
  const json = (body: Fields, status = 200) => Response.json({ store: 'st', seq, ...body }, { status });
  const fetch = async (input: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(input);
    const p = pathname.replace('/api/v0', '');
    if (p === '/sessions') return json({ sessions: [{ id: 's1', title: 's1', agent: 'claude', folder: '/w', open: false, resumable: true, usage: null, cost_usd: null }] });
    if (p === '/turns') {
      if (init?.method === 'POST') return json({ error: 'message refused' }, 409);
      const end = turns.findIndex((t) => t.started_seq >= Number(searchParams.get('before') ?? Infinity));
      const older = end < 0 ? turns : turns.slice(0, end);
      const first = older.filter((t) => t.started).at(-Number(searchParams.get('limit')));
      const page = first ? older.slice(older.indexOf(first)) : older;
      return json({ turns: [...page].reverse(), next_before: page.length < older.length ? first!.started_seq : null });
    }
    if (p === '/events') return new Response(new ReadableStream({ start: (c) => { stream = c; } }), { headers: { 'Content-Type': 'text/event-stream' } });
    if (p === '/sessions/s1/events') return json({ events: [], next_after: null });
    const one = turns.find((t) => p === `/turns/${t.id}`);
    return one ? json({ turn: { ...one, prompt: `message of ${one.id}` } }) : json({ error: 'not found' }, 404);
  };
  // The turn ends: the list gains it, and the event stream says so.
  const end = (turn: Row) => act(async () => {
    turns.push(turn);
    const event = { id: `e${++seq}`, seq, time: turn.ended, kind: 'turn.ended', turn: turn.id, job_session: 's1' };
    stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
  });
  return { fetch, end };
}

// The cockpit on these turns, at the Session panel, with what the chat says of
// each: its title, its message and how it ended.
async function open(turns: Row[]) {
  const { fetch, end } = service(turns);
  vi.stubGlobal('fetch', vi.fn(fetch));
  const { container } = await render(<App dataSource={new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' })} />);
  await flushTurns();
  const text = (el: Element, sel: string) => el.querySelector(sel)?.textContent;
  const chat = [...container.querySelectorAll('#convo .tb')].map((tb) => [text(tb, '.tb-h b'), text(tb, '.bubble'), text(tb, '.tb-state')]);
  const toSession = () => click([...container.querySelectorAll('#p-head .crumb')].find((c) => c.textContent === 'Session'));
  await click(container.querySelector('#convo .tb'));
  await flushTurns();
  await toSession();

  const total = () => text(container, '#p-head .ch-sub');
  const trs = () => [...container.querySelectorAll('#d-body table.turns tr.ev')];
  // Each row: its number, the name of its button and its outcome.
  const rows = () => trs().map((tr) => [text(tr, 'td'), tr.querySelector('.row-open')!.getAttribute('aria-label'), text(tr, 'td:last-child')]);
  // The panel each row opens: its title and its message.
  const opened = async () => {
    const heads = [];
    for (let i = 0; i < trs().length; i++) {
      await click(trs()[i].querySelector('.row-open'));
      heads.push([text(container, '#p-head .ph-n'), text(container, '#p-head .ph-t')]);
      await toSession();
    }
    return heads;
  };
  return { container, chat, total, rows, opened, end };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('a turn that failed before it started has no number; one that started and failed keeps its own', async () => {
  const { chat, total, rows, opened } = await open([
    unstarted('t_signedout', 0, 1, { state: 'failed', error: NOT_SIGNED_IN }),
    started('t_ran', 1, 60, 62, { state: 'failed', exit_code: 1, error: 'invalid x-api-key' }),
  ]);
  expect({ chat, total: total(), rows: rows(), opened: await opened() }).toEqual({
    chat: [
      ['Did not start', 'message of t_signedout', `failed · ${NOT_SIGNED_IN}`],
      ['Turn 1', 'message of t_ran', 'failed · invalid x-api-key'],
    ],
    total: '1 turn',
    rows: [['—', 'Open turn that did not start: message of t_signedout', 'failed'], ['1', 'Open turn 1', 'failed']],
    opened: [['Did not start', 'message of t_signedout'], ['Turn 1 of 1', 'message of t_ran']],
  });
});

it('a message canceled in the queue has no number, and the turn after it keeps its own', async () => {
  // Turn 1 runs from 10 to 40. The message is sent and canceled meanwhile.
  const { chat, total, rows, opened } = await open([
    started('t_first', 1, 10, 40),
    unstarted('t_canceled', 20, 30, { state: 'canceled', stopped: true }),
    started('t_second', 2, 50, 60),
  ]);
  expect({ chat: chat.map((c) => c[0]), total: total(), rows: rows(), opened: await opened() }).toEqual({
    // The chat leaves the canceled message out, as before.
    chat: ['Turn 1', 'Turn 2'],
    total: '2 turns',
    rows: [['1', 'Open turn 1', 'completed'], ['—', 'Open turn that did not start: message of t_canceled', 'canceled'], ['2', 'Open turn 2', 'completed']],
    opened: [['Turn 1 of 2', 'message of t_first'], ['Did not start', 'message of t_canceled'], ['Turn 2 of 2', 'message of t_second']],
  });
});

it('in a long session, a message canceled while only the newest turns are read takes no number', async () => {
  const { container, total, rows, end } = await open(Array.from({ length: 100 }, (_, i) => started(`t_${i + 1}`, i + 1, 10 * i + 5, 10 * i + 9)));
  const from = (n: number) => Array.from({ length: 101 - n }, (_, i) => [`${n + i}`, `Open turn ${n + i}`, 'completed']);
  expect([total(), rows()]).toEqual(['100 turns', from(51)]);

  await end(unstarted('t_canceled', 1000, 1001, { state: 'canceled', stopped: true }));
  await until(() => rows().length === 51, 'the canceled message');
  const canceled = ['—', expect.stringContaining('Open turn that did not start'), 'canceled'];
  expect([total(), rows()]).toEqual(['100 turns', [...from(51), canceled]]);

  await click(container.querySelector('#d-body .older-load'));
  await until(() => rows().length === 101, 'the earlier turns');
  expect([total(), rows()]).toEqual(['100 turns', [...from(1), canceled]]);
});

it('a session whose only turn failed before it started has 0 turns', async () => {
  const { total, rows } = await open([unstarted('t_signedout', 0, 1, { state: 'failed', error: NOT_SIGNED_IN })]);
  expect([total(), rows()[0][0]]).toEqual(['0 turns', '—']);
});

it('a turn stopped after it started, before its first model call, keeps its number', async () => {
  const { total, rows } = await open([started('t_first', 1, 10, 20), started('t_stopped', 2, 30, 31, { state: 'canceled', stopped: true, model: '', model_calls: 0 })]);
  expect([total(), rows()[1]]).toEqual(['2 turns', ['2', 'Open turn 2', 'canceled']]);
});

it('on an older service without turn numbers, a pre-start failure takes no number', async () => {
  const { total, rows } = await open([
    unstarted('t_signedout', 0, 1, { state: 'failed', error: NOT_SIGNED_IN }),
    started('t_a', 1, 10, 20, { number: undefined }),
    started('t_b', 2, 30, 40, { number: undefined }),
  ]);
  expect([total(), rows().map((r) => r[0])]).toEqual(['2 turns', ['—', '1', '2']]);
});

it('a refused message appears once between turns 1 and 2 despite an earlier pre-start failure', async () => {
  const { container, end } = await open([
    unstarted('t_signedout', 0, 1, { state: 'failed', error: NOT_SIGNED_IN }),
    started('t_first', 1, 10, 20),
  ]);
  const box = container.querySelector('#c-reply textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'try again');
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(container.querySelector('#c-reply .go'));
  await until(() => !!container.querySelector('.tb.pending.failed'), 'the refused message');
  const messages = () => [...container.querySelectorAll('#convo .tb .bubble')].map((b) => b.textContent);
  // A later failure adds a row without advancing the turn count.
  await end(unstarted('t_later', 25, 26, { state: 'failed', error: NOT_SIGNED_IN }));
  await until(() => messages().includes('message of t_later'), 'the later failure');
  const beforeSecond = ['message of t_signedout', 'message of t_first', 'try again', 'message of t_later'];
  expect(messages()).toEqual(beforeSecond);
  await end(started('t_second', 2, 30, 40));
  await until(() => messages().includes('message of t_second'), 'turn 2');
  expect(messages()).toEqual([...beforeSecond, 'message of t_second']);
});

it.each([
  ['working', undefined],
  ['completed', at(1)],
])('a %s turn listed without its start is not one that did not start', async (state, ended) => {
  const { chat } = await open([unstarted('t_a', 0, 1, { state, ended })]);
  expect(chat[0][0]).toBe('Turn 1');
});
