// @vitest-environment jsdom
// Where a person meets an error: one line on the thing that failed, and its
// whole text one click away, never only in a hover.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { NARROW_QUERY } from '../columns';
import { CallPanel } from '../components/CallPanel';
import { ConvoColumn } from '../components/ConvoColumn';
import { LiveDataSource } from '../data/LiveDataSource';
import { callGroups, createEmptyUsage } from '../data/turns';
import { CockpitEvent, DataSource, SessionDetail, Turn } from '../types';
import { click, ev, flushTurns, liveReplay, openSession, panelOpen, render, shownSession, unmountAll, until } from './helpers';

afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

const S = 's_0123456789abcdef';
// The error of #379: 2,021 characters, most of them the command.
const COMMAND = `env HOME=/x ${'y'.repeat(1670)} login`;
const SAID = 'Claude Code uses a login of this agent\'s own home on neon. If you have just logged it in, send again in a minute. To log it in, run this on neon as you: ';
const LONG = SAID.padStart(2021 - COMMAND.length, 'Why. ') + COMMAND;

// The cockpit on one session whose turn T1 has these fields.
async function open(fields: Partial<Turn>, more: Partial<DataSource> = {}) {
  const live = liveReplay([
    ev({ session: S, kind: 'turn.started', turn: 'T1', text: 'hi' }),
    // One call, never answered: a canceled turn with none is not shown.
    ev({ session: S, kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
    ev({ session: S, kind: 'turn.completed', turn: 'T1' }),
  ]);
  const { getTurns } = live.source;
  live.source.getTurns = async (id) => {
    const list = await getTurns(id);
    return { ...list, turns: list.turns.map((t) => ({ ...t, ...fields })) };
  };
  Object.assign(live.source, more);
  const { container: c } = await render(<App dataSource={live.source} />);
  // A phone starts on the list of sessions.
  if (window.matchMedia?.(NARROW_QUERY).matches) {
    await until(() => !!c.querySelector('#sessions [data-session]'), 'the session');
    await click(c.querySelector('#sessions [data-session]'));
  }
  await until(() => !!c.querySelector('#convo .tb'), 'the turn');
  await flushTurns();
  return c;
}
const line = (c: Element) => c.querySelector<HTMLButtonElement>('#convo .tb-foot button.err-line')!;
const tab = (c: Element, name: string) => [...c.querySelectorAll('#right .tab')].find((t) => t.textContent === name)!;

describe('a failed turn', () => {
  it('has one line that opens the panel on the whole error, its command to copy, then the agent’s own lines', async () => {
    const writeText = vi.fn();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    expect(LONG).toHaveLength(2021);
    const c = await open({ state: 'failed', error: LONG, errorTail: 'line one\nline two' });
    // Another tab was used last: the line still opens the one with the error.
    await click(c.querySelector('#convo .tb'));
    await until(() => !!tab(c, 'Tools'), 'the tabs');
    await click(tab(c, 'Tools'));
    expect(c.querySelector('#right')!.textContent).not.toContain(LONG);
    await click(line(c));
    expect(panelOpen(c)).toBe(true);
    expect(c.querySelector('#right .form-error')!.textContent!.trim()).toBe(LONG);
    expect(c.querySelector('#right .form-error code')!.textContent).toBe(COMMAND);
    await click(c.querySelector('#right .form-error .copy'));
    expect(writeText).toHaveBeenCalledWith(COMMAND);
    expect(c.querySelector('#right .turn-err .term')!.textContent).toBe('line one\nline two');
    // A button takes the keyboard. No hover holds what the line cuts.
    expect(line(c).tabIndex).toBe(0);
    expect(c.querySelector('#convo .tb [title*="logged it in"]')).toBeNull();
  });

  it('shows its error though its events cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const c = await open({ state: 'failed', error: LONG }, { getTurn: () => Promise.reject(new Error('no')) });
    await click(line(c));
    expect(c.querySelector('#right .form-error')!.textContent!.trim()).toBe(LONG);
  });

  it('says the same words once, and marks a command in backticks', async () => {
    const c = await open({ state: 'failed', error: 'Run `agentbus join` again.', errorTail: 'Run `agentbus join` again.' });
    await click(line(c));
    expect(c.querySelector('#right .form-error code')!.textContent).toBe('agentbus join');
    expect(c.querySelector('#right .turn-err .term')).toBeNull();
  });

  it('that says nothing has nothing to open', async () => {
    const c = await open({ state: 'failed' });
    expect(c.querySelector('#convo .tb-state')!.textContent).toBe('failed');
    expect(line(c)).toBeNull();
  });
});

// "Yet" is for a turn that can still answer (#393). The phone shows the same
// pane as its own column.
describe.each([
  ['desktop', false],
  ['phone', true],
])('a turn with no reply, at %s width', (_width, narrow) => {
  const pane = async (fields: Partial<Turn>) => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: narrow && query === NARROW_QUERY, addEventListener() {}, removeEventListener() {} }));
    const c = await open(fields);
    await click(c.querySelector('#convo .tb'));
    await until(() => !!tab(c, 'Result'), 'the tabs');
    return c.querySelector('#right #d-body')!;
  };

  it('that failed shows its error, or its agent’s last lines, and no line under it', async () => {
    for (const said of [{ error: 'It broke.' }, { errorTail: 'exit 1' }]) {
      const body = await pane({ state: 'failed', ...said });
      expect(body.querySelector('.turn-err')!.textContent).toContain(Object.values(said)[0]);
      expect(body.textContent).not.toContain('No reply');
      unmountAll();
    }
  });

  it.each<[string, Partial<Turn>, string]>([
    ['failed with nothing to read', { state: 'failed' }, 'No reply.'],
    ['was canceled', { state: 'canceled', stopped: true }, 'No reply.'],
    ['completed', { state: 'completed' }, 'No reply.'],
    ['still works', { state: 'working' }, 'No reply yet.'],
  ])('that %s says so', async (_what, fields, words) => {
    expect([...(await pane(fields)).querySelectorAll('p.dim')].map((p) => p.textContent)).toEqual([words]);
  });
});

describe('a model call with no reply', () => {
  const lines = async (state: Turn['state'], replied = false) => {
    const { source } = liveReplay([
      ev({ session: S, kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'hi' }),
      ev({ session: S, kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
      ...(replied ? [ev({ session: S, kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200 })] : []),
    ]);
    const turn = { ...(await openSession(source, S))!.turnsList[0], state };
    const call = callGroups(turn.detail!).groups[0];
    const { container: c } = await render(<CallPanel turn={turn} call={call} tab="reply" onTab={() => undefined} />);
    return [...c.querySelectorAll('#d-body p.dim')].map((p) => p.textContent);
  };

  it.each(['failed', 'canceled', 'completed'] as const)('of a turn that %s does not say yet', async (state) => {
    expect(await lines(state)).toEqual(['No reply.', 'No tool calls.']);
    expect(await lines(state, true)).toEqual(['No text.', 'No tool calls.']);
  });

  it('of a turn at work says yet for what can still come', async () => {
    expect(await lines('working')).toEqual(['No reply yet.', 'No tool calls yet.']);
    expect(await lines('working', true)).toEqual(['No text.', 'No tool calls yet.']);
  });
});

describe('the result card of asked work that failed', () => {
  const ASKED = 's_asked';
  const WHY = 'the box could not be made on neon, '.repeat(12).trim();
  // As the service writes a result: the error cut to one line of its own.
  const RESULT = `[AgentBus notice: result, from agent Gone]\n\nAgent: Gone (id a_gone)\nTurn: W2, failed (refused)\nSession: ${ASKED}\nError: ${WHY.slice(0, 80)}…\n`;
  const origin = { kind: 'result' as const, session: ASKED, turn: 'W2', agent: 'a_gone', replyTo: 'm_1' };
  const asked = ['W1', 'W2', 'W3'].flatMap((turn) => [
    ev({ session: ASKED, kind: 'turn.started', turn, text: `do ${turn}` }),
    ev({ session: ASKED, kind: 'turn.completed', turn }),
  ]);

  // The cockpit on S, whose T1 was given the result. paged: W2 is not on the
  // newest page of its session.
  let shownSource: DataSource | undefined;
  let shownPush: ((e: CockpitEvent) => void) | undefined;
  let listAll = false;
  async function result(more: Partial<DataSource> = {}, paged = false) {
    const live = liveReplay([
      ...asked,
      ev({ session: S, kind: 'turn.started', turn: 'T1', text: RESULT }),
      ev({ session: S, kind: 'turn.completed', turn: 'T1' }),
    ]);
    const { getTurns } = live.source;
    const whole = async (id: string) => {
      const list = await getTurns(id);
      return { ...list, turns: list.turns.map((t) => (t.id === 'T1' ? { ...t, prompt: RESULT, origin } : t.id === 'W2' ? { ...t, state: 'failed' as const, error: WHY } : t)) };
    };
    live.source.getTurns = async (id) => {
      const list = await whole(id);
      return paged && !listAll && id === ASKED ? { ...list, turns: list.turns.slice(2), older: true } : list;
    };
    live.source.getOlderTurns = async (id) => ({ ...(await whole(id)), older: false });
    Object.assign(live.source, more);
    [shownSource, shownPush, listAll] = [live.source, live.push, false];
    const { container: c } = await render(<App dataSource={live.source} />);
    await until(() => !!c.querySelector('.reply-card'), 'the card');
    await flushTurns();
    return c;
  }
  const cardLine = (c: Element) => c.querySelector<HTMLButtonElement>('.reply-card button.why');

  it.each([['on the newest page', false], ['on an older page', true]])('opens the turn it is about, with the whole error (%s)', async (_what, paged) => {
    const c = await result({}, paged);
    await click(cardLine(c));
    await until(() => shownSession(c) === ASKED && !!c.querySelector('#right .turn-err'), 'the asked turn');
    expect(panelOpen(c)).toBe(true);
    expect(c.querySelector('#right .ph-n')!.textContent).toBe('Turn 2 of 3');
    expect(c.querySelector('#right .turn-err .form-error')!.textContent!.trim()).toBe(WHY);
  });

  it.each<[string, Partial<DataSource>]>([
    ['is not in the record', { getTurn: async () => null }],
    ['may not be read', { getTurn: () => Promise.reject(new Error('your key may not')) }],
  ])('stays where it is and shows all it has when that turn %s', async (_what, more) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const c = await result(more);
    await click(cardLine(c));
    await until(() => !cardLine(c), 'the answer');
    expect(shownSession(c)).toBe(S);
    const card = c.querySelector('.reply-card')!;
    expect(card.querySelector('.why.whole')!.textContent).toBe(`${WHY.slice(0, 80)}…`);
    expect(card.textContent).toContain('Its turn cannot be read.');
  });

  it('gives way to a turn picked while it is read', async () => {
    let answer = () => {};
    const reads: string[] = [];
    const c = await result();
    const src = shownSource!;
    const { getTurn } = src;
    src.getTurn = (s, t) => {
      reads.push(t);
      return t === 'W2' ? new Promise((ok) => (answer = () => ok(getTurn(s, t)))) : getTurn(s, t);
    };
    await click(cardLine(c));
    expect(reads).toEqual(['W2']);
    await click(c.querySelector('#convo .tb'));
    await act(async () => answer());
    await flushTurns();
    expect(shownSession(c)).toBe(S);
    expect(c.querySelector('#right .ph-n')!.textContent).toBe('Turn 1 of 1');
    // It was read, so the card does not say otherwise.
    expect(cardLine(c)).not.toBeNull();
  });

  it.each<[string, () => ReturnType<NonNullable<DataSource['getOlderTurns']>>]>([
    ['the older page cannot be read', () => Promise.reject(new Error('no'))],
    ['the pages end without it', async () => ({ turns: [], older: false })],
  ])('ends, and says so with all the card had, when %s', async (_what, older) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const getOlderTurns = vi.fn(older);
    const c = await result({ getOlderTurns }, true);
    const note = () => c.querySelector('#c-head [role="alert"]')?.textContent;
    await click(cardLine(c));
    await until(() => shownSession(c) === ASKED, 'the asked session');
    await flushTurns();
    expect(getOlderTurns).toHaveBeenCalledTimes(1);
    expect(note()).toBe(`The turn cannot be read. Its error: ${WHY.slice(0, 80)}…`);
    // The turn is listed later: nothing opens over what the person does by then.
    const src = shownSource!;
    src.getOlderTurns = async (id) => ({ ...(await src.getTurns(id)), older: false });
    listAll = true;
    await act(async () => shownPush!(ev({ session: ASKED, kind: 'turn.started', turn: 'W4', text: 'more' })));
    await until(() => c.querySelectorAll('#convo .tb').length === 4, 'the whole list');
    await flushTurns();
    expect(panelOpen(c)).toBe(false);
    await click(c.querySelector('.c-act-dismiss'));
    expect(note()).toBeUndefined();
  });

  it('shows it whole at once where nothing can be opened', async () => {
    const t = { id: 'T1', turnNumber: 1, sessionId: S, startedAt: '2026-12-29T07:00:00Z', prompt: RESULT, origin, state: 'completed', agent: 'claude', usage: createEmptyUsage() } as unknown as Turn;
    const session = { id: S, title: 's', agent: 'claude', turns: 1, turnsList: [t], usage: createEmptyUsage() } as unknown as SessionDetail;
    const { container: c } = await render(<ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} />);
    expect(cardLine(c)).toBeNull();
    expect(c.querySelector('.reply-card .why.whole')!.textContent).toBe(`${WHY.slice(0, 80)}…`);
  });
});

it('a refused Export or Archive says why under the header, whole, until it is dismissed', async () => {
  const no = (words: string) => async () => Promise.reject(new Error(words));
  const session = { id: S, title: 's', agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage() } as unknown as SessionDetail;
  const { container: c } = await render(
    <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} archived onExport={no('no record')} onArchiveSession={no('your key may not archive')} />,
  );
  const said = () => [...c.querySelectorAll('#c-head [role="alert"]')].map((x) => x.textContent);
  await click(c.querySelector('.c-export'));
  expect(said()).toEqual(['Export failed: no record']);
  // The newest one stands alone, and no hover repeats it.
  await click(c.querySelector('.c-archive'));
  expect(said()).toEqual(['your key may not archive']);
  expect(c.querySelector('#c-head [title*="may not"]')).toBeNull();
  await click(c.querySelector('.c-act-dismiss'));
  expect(said()).toEqual([]);
});

it('the live source reads what the agent wrote', async () => {
  const row = { id: 'T1', session: S, number: 1, state: 'failed', error: 'no', error_tail: 'a\nb\n' };
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ store: 'st', seq: 1, turns: [row], next_before: null })));
  const { turns } = await new LiveDataSource({ baseUrl: 'http://svc', token: 't' }).getTurns(S);
  expect(turns[0]).toMatchObject({ error: 'no', errorTail: 'a\nb' });
});
