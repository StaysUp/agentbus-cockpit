// @vitest-environment jsdom
// When Claude Code compacts its history in the middle of a turn, the summary
// it writes ends like an answer, so the API lists it among the turn's
// replies. The chat folds it to one line. A reply is that summary only when
// its shape and the record's history.compacted both say so (#204).
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ConvoColumn } from '../components/ConvoColumn';
import { RightPanel } from '../components/RightPanel';
import { compactedAfter, summaryText } from '../data/historySummary';
import { LiveDataSource } from '../data/LiveDataSource';
import { buildTurns, createEmptyUsage, turnDetail } from '../data/turns';
import { CockpitEvent, DataSource, SessionDetail, Turn, TurnText } from '../types';
import { ev as anEvent, flushTurns, liveReplay, render, unmountAll, until } from './helpers';

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const SUMMARY = '<analysis>\nWhat I looked at.\n</analysis>\n\n<summary>\n1. Primary Request and Intent:\n   Fix the parser.\n</summary>';

let n = 0;
const ev = (kind: string, time: string, f: Partial<CockpitEvent> = {}): CockpitEvent =>
  ({ id: `e${++n}`, kind, time: `2026-12-24T10:${time}Z`, session: 's', turn: 'T1', ...f }) as CockpitEvent;
// The record's order is its seq: number the events as they are listed.
const record = (...events: CockpitEvent[]): CockpitEvent[] => events.map((e, i) => ({ ...e, seq: i + 1 }));

// One model call that ends the way an answer does.
const answered = (x: string, minute: string, text: string): CockpitEvent[] => [
  ev('model.requested', `${minute}:00`, { exchange: x }),
  ev('model.responded', `${minute}:10`, { exchange: x, text, status: 200 }),
  ev('turn.completed', `${minute}:11.5`, { exchange: x }),
];
// The same event as a service at UTC+3 writes it.
const atOffset = (e: CockpitEvent): CockpitEvent => ({ ...e, time: e.time.replace('T10:', 'T13:').replace('Z', '+03:00') });
const compacted = (x: string, minute: string) => ev('history.compacted', `${minute}:01`, { exchange: x });

// A turn: the summary, then the call after it, compacted, which answers.
const started = () => ev('turn.started', '00:00', { text: 'fix the parser', agent: 'claude' });
const turn = (text = SUMMARY): CockpitEvent[] => {
  const [asked, ...rest] = answered('x2', '02', 'The parser is fixed.');
  return record(started(), ...answered('x1', '01', text), asked, compacted('x2', '02'), ...rest);
};
const AT = '2026-12-24T10:01:11.5Z';
const ended = () => ev('run.ended', '09:00');
// The same turn with the summary prepared ahead: a tool call runs on the full
// history before the compacted one.
const preparedAhead = (): CockpitEvent[] => {
  const [s, a, b, c, ...rest] = turn();
  const working = [ev('model.requested', '01:20', { exchange: 'w' }), ev('model.responded', '01:30', { exchange: 'w', status: 200 })];
  return record(s, a, b, c, ...working, ...rest);
};

const session = (events: CockpitEvent[]): SessionDetail => {
  const [t] = buildTurns('s', events);
  return { id: 's', title: 's', agent: 'claude', turns: 1, turnsList: [{ ...t, detail: turnDetail(events) }], usage: createEmptyUsage() } as unknown as SessionDetail;
};
const chat = (events: CockpitEvent[]) => render(<ConvoColumn session={session(events)} selectedTurn={null} onSelectTurn={() => {}} />);
const fold = (c: ParentNode) => c.querySelector<HTMLButtonElement>('.m-summary button[aria-expanded]');

describe('summaryText', () => {
  it('reads the summary without its tags and its analysis', () => {
    expect(summaryText(SUMMARY)).toBe('1. Primary Request and Intent:\n   Fix the parser.');
    expect(summaryText('<summary>Short.</summary>')).toBe('Short.');
  });

  it('keeps what follows the closing tag, and a summary that was never closed', () => {
    expect(summaryText('<summary>One.</summary>\nTwo.')).toBe('One.\nTwo.');
    expect(summaryText('<summary>\nCut off')).toBe('Cut off');
  });

  it('keeps a closing tag the summary quotes', () => {
    expect(summaryText('<summary>\nIt ends with `</summary>`.\n</summary>')).toBe('It ends with `</summary>`.');
  });

  it('keeps a quoted closing tag when the summary was never closed', () => {
    expect(summaryText('<summary>\nUse `</summary>` to close it')).toBe('Use `</summary>` to close it');
  });

  it('is undefined for a reply that only mentions the tag, or holds nothing', () => {
    for (const text of ['Use `<summary>` in HTML.', '```html\n<summary>x</summary>\n```', '<details><summary>x</summary></details>', '<summary></summary>', '']) {
      expect(summaryText(text), text).toBeUndefined();
    }
  });
});

describe('compactedAfter', () => {
  it('is true when the call right after the answer was compacted', () => {
    expect(compactedAfter(turn(), AT)).toBe(true);
  });

  it('matches the answer by instant, however its time is written', () => {
    expect(compactedAfter(turn(), '2026-12-24T10:01:11.500Z')).toBe(true);
  });

  // The service writes an event's time with its own offset, a reply's in UTC.
  it('matches the answer when the service is not on UTC', () => {
    expect(compactedAfter(turn().map(atOffset), AT)).toBe(true);
    expect(compactedAfter(turn().map(atOffset), '2026-12-24T10:01:12.5Z')).toBe(false);
  });

  // Claude Code can prepare the summary ahead, and go on working until the
  // context is full. Only then does a call carry it.
  it('is true when other calls ran between the summary and the compaction', () => {
    expect(compactedAfter(preparedAhead(), AT)).toBe(true);
  });

  it('gives a compaction to the last summary before it', () => {
    const [asked, ...rest] = answered('x3', '03', 'Done.');
    const events = record(started(), ...answered('x1', '01', SUMMARY), ...answered('x2', '02', '<summary>Newer.</summary>'), asked, compacted('x3', '03'), ...rest);
    expect(compactedAfter(events, AT)).toBe(false);
    expect(compactedAfter(events, '2026-12-24T10:02:11.5Z')).toBe(true);
  });

  it('is false while nothing was compacted, and once the run ended so', () => {
    const plain = turn().filter((e) => e.kind !== 'history.compacted');
    expect(compactedAfter(plain.slice(0, 4), AT)).toBe(false);
    expect(compactedAfter(plain, AT)).toBe(false);
    expect(compactedAfter(record(...plain, ended()), AT)).toBe(false);
  });

  // Services before 0.7.0 could record history.compacted on a side call.
  it('does not count a side call or a probe recorded as compacted', () => {
    const [s, a, b, c, ...rest] = turn().filter((e) => e.kind !== 'history.compacted');
    for (const mark of [{ side: true }, { probe: true }]) {
      const beside = [ev('model.requested', '01:30', { exchange: 'b', ...mark }), ev('history.compacted', '01:31', { exchange: 'b', ...mark })];
      expect(compactedAfter(record(s, a, b, c, ...beside, ...rest, ended()), AT)).toBe(false);
    }
  });

  it('does not take a side call’s summary, such as a subagent’s, for a newer one', () => {
    const [s, a, b, c, ...rest] = turn();
    const beside = [ev('model.requested', '01:30', { exchange: 'b', side: true }), ev('model.responded', '01:40', { exchange: 'b', side: true, status: 200, text: SUMMARY })];
    expect(compactedAfter(record(s, a, b, c, ...beside, ...rest), AT)).toBe(true);
  });

  it('a later compaction says nothing of an earlier answer', () => {
    const [asked, ...rest] = answered('x3', '03', 'Done.');
    const events = record(started(), ...answered('x1', '01', 'First.'), ...answered('x2', '02', SUMMARY), asked, compacted('x3', '03'), ...rest);
    expect(compactedAfter(events, AT)).toBe(false);
    expect(compactedAfter(events, '2026-12-24T10:02:11.5Z')).toBe(true);
  });
});

describe('the summary in the conversation', () => {
  it('shows as one folded line, and the answer as before', async () => {
    const r = await chat(turn());
    expect(fold(r.container)?.textContent).toContain('History compacted');
    expect(fold(r.container)?.getAttribute('aria-expanded')).toBe('false');
    expect(r.container.textContent).not.toContain('Primary Request');
    const replies = [...r.container.querySelectorAll('.tb .m-agent')];
    expect(replies.map((x) => x.textContent)).toEqual([expect.stringContaining('The parser is fixed.')]);
  });

  it('folds one prepared ahead of the compaction', async () => {
    const r = await chat(preparedAhead());
    expect(fold(r.container)?.textContent).toContain('History compacted');
    expect(r.container.textContent).not.toContain('Primary Request');
  });

  it('opens on a click, without its tags, and closes again', async () => {
    const r = await chat(turn());
    await act(async () => fold(r.container)!.click());
    expect(fold(r.container)?.getAttribute('aria-expanded')).toBe('true');
    const text = r.container.querySelector('.m-summary')!.textContent!;
    expect(text).toContain('Primary Request and Intent');
    expect(text).not.toMatch(/<\/?(summary|analysis)>/);
    await act(async () => fold(r.container)!.click());
    expect(r.container.textContent).not.toContain('Primary Request');
  });

  it('folds each summary of a turn that compacted twice', async () => {
    const [asked2, ...rest2] = answered('x2', '02', '<summary>The second one.</summary>');
    const [asked3, ...rest3] = answered('x3', '03', 'Done.');
    const r = await chat(record(started(), ...answered('x1', '01', SUMMARY), asked2, compacted('x2', '02'), ...rest2, asked3, compacted('x3', '03'), ...rest3));
    expect(r.container.querySelectorAll('.m-summary')).toHaveLength(2);
    expect(r.container.querySelectorAll('.tb .m-agent')).toHaveLength(1);
  });

  // Never hide what the agent said to the person.
  it('leaves an answer that opens with the tag when nothing was compacted', async () => {
    const r = await chat(turn().filter((e) => e.kind !== 'history.compacted'));
    expect(fold(r.container)).toBeNull();
    expect(r.container.textContent).toContain('Primary Request');
  });

  it('leaves an ordinary answer before a call recorded as compacted, as services before 0.6.16 did', async () => {
    const r = await chat(turn('The build is running.'));
    expect(fold(r.container)).toBeNull();
    expect(r.container.textContent).toContain('The build is running.');
  });

  it('folds in the turn panel too', async () => {
    const s = session(turn());
    const r = await render(<RightPanel turn={s.turnsList[0]} session={s} totalTurns={1} />);
    expect(fold(r.container)?.textContent).toContain('History compacted');
    expect(r.container.textContent).not.toContain('Primary Request');
  });

  it('starts folded in the turn panel for each turn', async () => {
    const s = session(turn());
    let pick: (t: Turn) => void = () => {};
    const Panel = () => {
      const [t, set] = useState<Turn>(s.turnsList[0]);
      pick = set;
      return <RightPanel turn={t} session={s} totalTurns={2} />;
    };
    const r = await render(<Panel />);
    await act(async () => fold(r.container)!.click());
    // The same turn read again stays open; another one starts folded.
    await act(async () => pick({ ...s.turnsList[0] }));
    expect(fold(r.container)?.getAttribute('aria-expanded')).toBe('true');
    await act(async () => pick({ ...s.turnsList[0], id: 'T2' }));
    expect(fold(r.container)?.getAttribute('aria-expanded')).toBe('false');
  });

  it('stays in the turn panel when the turn ended on it', async () => {
    const s = session(record(...turn().slice(0, 6), ended()));
    const r = await render(<RightPanel turn={s.turnsList[0]} session={s} totalTurns={1} />);
    expect(fold(r.container)?.textContent).toContain('History compacted');
    expect(r.container.textContent).not.toContain('Primary Request');
  });
});

describe('getTurnText marks a history summary', () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  // A service that answers the single turn and its events, and counts the
  // reads of each.
  function service(state: { replies: { text: string; time: string }[]; events: CockpitEvent[]; fail?: boolean }) {
    const reads = { turn: 0, events: 0 };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (new URL(input).pathname.endsWith('/events')) {
          reads.events++;
          return state.fail ? new Response('{"error":"no"}', { status: 500 }) : json({ store: 'st', events: state.events, next_after: null });
        }
        reads.turn++;
        return json({ turn: { id: 'T1', session: 's', prompt: 'p', reply: state.replies.at(-1)?.text, replies: state.replies } });
      })
    );
    return { reads, src: new LiveDataSource({ baseUrl: 'http://127.0.0.1:1' }) };
  }
  const both = [{ text: SUMMARY, time: AT }, { text: 'The parser is fixed.', time: '2026-12-24T10:02:11.5Z' }];

  it('marks it from the turn’s events, and reads them once', async () => {
    const { reads, src } = service({ replies: both, events: turn() });
    const t = await src.getTurnText('s', 'T1');
    expect(t.replies?.map((r) => r.summary)).toEqual(['1. Primary Request and Intent:\n   Fix the parser.', undefined]);
    await src.getTurnText('s', 'T1');
    expect(reads).toEqual({ turn: 2, events: 1 });
  });

  it('reads no events for a turn whose replies have no summary’s shape', async () => {
    const { reads, src } = service({ replies: [both[1]], events: turn() });
    await src.getTurnText('s', 'T1');
    expect(reads.events).toBe(0);
  });

  it('asks again while the record cannot say yet', async () => {
    const state = { replies: both.slice(0, 1), events: turn().slice(0, 4) };
    const { reads, src } = service(state);
    expect((await src.getTurnText('s', 'T1')).replies?.[0].summary).toBeUndefined();
    state.events = turn().slice(0, 6);
    expect((await src.getTurnText('s', 'T1')).replies?.[0].summary).toBeDefined();
    expect(reads.events).toBe(2);
  });

  it('marks it when the service is not on UTC', async () => {
    const { src } = service({ replies: both, events: turn().map(atOffset) });
    expect((await src.getTurnText('s', 'T1')).replies?.[0].summary).toBeDefined();
  });

  // Control can write run.ended itself, before a runner's last events arrive.
  it('marks it when the compaction is recorded after the run ended', async () => {
    const state = { replies: both, events: record(...turn().filter((e) => e.kind !== 'history.compacted'), ended()) };
    const { src } = service(state);
    expect((await src.getTurnText('s', 'T1')).replies?.[0].summary).toBeUndefined();
    state.events = record(...state.events, compacted('x2', '02'));
    expect((await src.getTurnText('s', 'T1')).replies?.[0].summary).toBeDefined();
  });

  // Stopped after the compaction, before the agent said anything more: the
  // service gives the last answer as the turn's reply.
  it('is not the reply of a turn that ended on it', async () => {
    const cut = record(...turn().slice(0, 6), ended());
    const { src } = service({ replies: both.slice(0, 1), events: cut });
    const t = await src.getTurnText('s', 'T1');
    expect(t.reply).toBeUndefined();
    expect(t.replies?.[0].summary).toBeDefined();
  });

  it('keeps the turn’s text when its events cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { src } = service({ replies: both, events: [], fail: true });
    const t = await src.getTurnText('s', 'T1');
    expect(t.replies).toEqual(both);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('a turn that compacts while it is on screen', () => {
  beforeEach(() => vi.useFakeTimers());

  it('folds the summary when history.compacted arrives, before the next reply', async () => {
    const first = anEvent({ session: 's1', kind: 'turn.started', turn: 'T0', text: 'first' });
    const row = (id: string, n: number, state: string) =>
      ({ id, sessionId: 's1', turnNumber: n, startedAt: first.time, prompt: '', state, usage: null, costUsd: null, costComplete: true }) as Turn;
    let on = false;
    let text: TurnText = { prompt: 'hello' };
    const { source, push } = liveReplay([first, anEvent({ session: 's1', kind: 'run.ended', turn: 'T0' })], {
      getTurns: async () => ({ turns: [row('T0', 1, 'completed'), ...(on ? [row('T1', 2, 'working')] : [])] }),
      getTurnText: async (_s: string, id: string) => (id === 'T1' ? text : { prompt: 'first', reply: 'First reply' }),
    } as Partial<DataSource>);
    const r = await render(<App dataSource={source} />);
    const convo = () => r.container.querySelector('#convo')!;
    await until(() => !!convo()?.textContent?.includes('First reply'), 'the session on screen');
    on = true;
    push(anEvent({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'hello' }));
    await until(() => !!convo().textContent?.includes('hello'), 'the turn on screen');

    text = { prompt: 'hello', reply: SUMMARY, replies: [{ text: SUMMARY, time: AT }] };
    push(anEvent({ session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'x1' }));
    push(anEvent({ session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: SUMMARY }));
    push(anEvent({ session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1' }));
    await flushTurns();

    // The next call starts. A read made now finds no compaction recorded yet.
    push(anEvent({ session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'x2' }));
    await flushTurns();
    expect(fold(convo())).toBeNull();

    // Only history.compacted says there is something new to read.
    text = { prompt: 'hello', replies: [{ text: SUMMARY, time: AT, summary: summaryText(SUMMARY) }] };
    push(anEvent({ session: 's1', kind: 'history.compacted', turn: 'T1', exchange: 'x2' }));
    await flushTurns();
    await until(() => fold(convo()) !== null, 'the summary folded');
    expect(convo().textContent).not.toContain('Primary Request');
  });

  // The text was read before the event, and nothing else says it is out of date.
  it('folds the summary when history.compacted arrives while the session loads', async () => {
    const first = anEvent({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'hello' });
    const row = { id: 'T1', sessionId: 's1', turnNumber: 1, startedAt: first.time, prompt: '', state: 'working', usage: null, costUsd: null, costComplete: true } as Turn;
    const reads: ((t: TurnText) => void)[] = [];
    const { source, push } = liveReplay([first], {
      getTurns: async () => ({ turns: [row] }),
      getTurnText: () => new Promise<TurnText>((done) => reads.push(done)),
    } as Partial<DataSource>);
    const r = await render(<App dataSource={source} />);
    await until(() => reads.length === 1, 'the first read of the text');
    push(anEvent({ session: 's1', kind: 'history.compacted', turn: 'T1', exchange: 'x2' }));
    await act(async () => reads[0]({ prompt: 'hello', replies: [{ text: SUMMARY, time: AT }] }));
    await until(() => reads.length === 2, 'the text read again');
    await act(async () => reads[1]({ prompt: 'hello', replies: [{ text: SUMMARY, time: AT, summary: summaryText(SUMMARY) }] }));
    await until(() => fold(r.container.querySelector('#convo')!) !== null, 'the summary folded');
  });
});
