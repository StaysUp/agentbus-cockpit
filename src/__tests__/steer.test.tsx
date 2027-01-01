// @vitest-environment jsdom
// Steer (DESIGN_steer.md, 0.6.15): a message to the agent of a working turn
// goes to that turn as a note. The cockpit sends as always. It shows Send
// rather than Queue where the message steers; a message offered to the turn
// with a small line that says the running turn gets it next, until the turn that took it
// shows it; the steer note inside that turn, where it was given, with its
// sender and message id; and why a message waits (agy, too long).
import { act } from 'react';
import { flushSync } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConvoColumn, Pending, QUEUED_POLL_MS } from '../components/ConvoColumn';
import { LiveDataSource } from '../data/LiveDataSource';
import { createEmptyUsage, turnDetail } from '../data/turns';
import { addNotes, MessageState, noteBytes, sentOf, SessionNotes, steerOf } from '../data/steer';
import { SavedAgent, SessionDetail, Started, Turn } from '../types';
import { ev, render } from './helpers';

const AGENTS: SavedAgent[] = [
  { id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' },
  { id: 'agy', name: 'Antigravity', harness: 'agy', access: 'subscription' },
  { id: 'a_rev', name: 'Reviewer', harness: 'codex', access: 'subscription' },
];

function turn(n: number, fields: Partial<Turn> = {}): Turn {
  return {
    id: `T${n}`,
    turnNumber: n,
    sessionId: 's',
    startedAt: '2026-12-08T10:00:00Z',
    prompt: `prompt ${n}`,
    state: 'completed',
    agent: 'claude',
    agentId: 'claude',
    usage: createEmptyUsage(),
    ...fields,
  } as Turn;
}

function session(turns: Turn[]): SessionDetail {
  return { id: 's', title: 's', agent: turns[0]?.agent ?? 'claude', agent_id: turns[0]?.agentId ?? 'claude', turns: turns.length, turnsList: turns, usage: createEmptyUsage(), resumable: true } as unknown as SessionDetail;
}

async function type(container: HTMLElement, text: string): Promise<void> {
  const box = container.querySelector('textarea') as HTMLTextAreaElement;
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    set.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const goLabel = (c: HTMLElement) => c.querySelector('button.go')?.textContent;
const whyLine = (c: HTMLElement) => c.querySelector('.reply-why')?.textContent ?? null;

// A column that keeps its own pending list, sending with send.
function column(turns: Turn[], send: () => Promise<Started>, getMessage?: (s: string, m: string) => Promise<MessageState | null>, onSelect = vi.fn()) {
  let pending: Pending[] = [];
  const Column = () => (
    <ConvoColumn
      session={session(turns)}
      selectedTurn={null}
      onSelectTurn={onSelect}
      agents={AGENTS}
      onSend={send}
      getMessage={getMessage}
      pending={pending}
      onPending={(u) => {
        pending = u(pending);
      }}
      keyed
    />
  );
  return Column;
}

async function sendText(r: { container: HTMLElement; root: { render: (n: React.ReactNode) => void } }, Column: React.FC, text: string) {
  await type(r.container, text);
  await act(async () => {
    (r.container.querySelector('form.box') as HTMLFormElement).requestSubmit();
  });
  await act(async () => r.root.render(<Column />));
}

const STEERED = (steer: string, state: string): Started => ({ session: 's', turn: 'T3', state, sent: { message: 'm_abc', steer, pending: state === 'pending' } }) as unknown as Started;

describe('steer', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('the button says Send where the message goes to the working turn, Queue where it waits', async () => {
    const working = [turn(1), turn(2, { state: 'working' })];
    const at = async (turns: Turn[], text: string) => {
      const r = await render(<ConvoColumn session={session(turns)} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} onSend={async () => undefined} />);
      await type(r.container, text);
      const label = goLabel(r.container);
      r.unmount();
      return label;
    };
    expect(await at(working, 'also check the tests')).toBe('Send');
    expect(await at(working, '!ls')).toBe('Queue');
    expect(await at([turn(1), turn(2, { state: 'working', agent: 'shell', agentId: undefined })], 'next')).toBe('Queue');
    expect(await at([turn(1)], 'next')).toBe('Send');
  });

  it('a message too long for a note, or for another agent, queues', () => {
    const running = { agent: 'claude', agentId: 'claude' };
    expect(steerOf({ running, agent: 'claude', command: false, text: 'x'.repeat(2048) }).steer).toBe(true);
    expect(steerOf({ running, agent: 'claude', command: false, text: 'x'.repeat(2049) }).steer).toBe(false);
    expect(steerOf({ running, agent: 'a_rev', command: false, text: 'hi' }).steer).toBe(false);
  });

  it('the space around a message does not count toward a note, as the service trims it first', async () => {
    // queue/notes.go noteText trims the message before it counts its bytes,
    // so 2048 bytes and the newline a paste leaves after them make a note.
    const running = { agent: 'claude', agentId: 'claude' };
    const text = `${'x'.repeat(2048)}\n`;
    expect(steerOf({ running, agent: 'claude', command: false, text }).steer).toBe(true);
    expect(steerOf({ running, agent: 'claude', command: false, text: `  ${'x'.repeat(2048)}  \n\n` }).steer).toBe(true);
    expect(steerOf({ running, agent: 'claude', command: false, text: `${'x'.repeat(2049)}\n` }).steer).toBe(false);
    const r = await render(<ConvoColumn session={session([turn(1), turn(2, { state: 'working' })])} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} onSend={async () => undefined} />);
    await type(r.container, text);
    expect(goLabel(r.container)).toBe('Send');
    expect(whyLine(r.container)).toBeNull();
    r.unmount();
  });

  it('the space trimmed is the service\'s (Go unicode.IsSpace), not JavaScript trim()', () => {
    // Go's strings.TrimSpace keeps U+FEFF and takes U+0085; trim() does the
    // opposite. The cockpit sends the draft as typed, so it measures it as
    // noteText will.
    const running = { agent: 'claude', agentId: 'claude' };
    const x = 'x'.repeat(2048);
    expect(noteBytes(`\uFEFF${x}`)).toBe(2051);
    expect(steerOf({ running, agent: 'claude', command: false, text: `\uFEFF${x}` }).steer).toBe(false);
    expect(noteBytes(`\u0085${x}\u0085`)).toBe(2048);
    expect(steerOf({ running, agent: 'claude', command: false, text: `\u0085${x}\u0085` }).steer).toBe(true);
    expect(noteBytes(`\u00a0\u3000\t${x}\u2028\r\n`)).toBe(2048);
    expect(noteBytes(`a \u00a0b`)).toBe(5);
  });

  it('a busy agy turn takes no note: the box queues and says why in one line', async () => {
    const turns = [turn(1, { agent: 'agy', agentId: 'agy' }), turn(2, { state: 'working', agent: 'agy', agentId: 'agy' })];
    const r = await render(<ConvoColumn session={session(turns)} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} onSend={async () => undefined} />);
    expect(whyLine(r.container)).toBeNull();
    await type(r.container, 'also check the tests');
    expect(goLabel(r.container)).toBe('Queue');
    expect(whyLine(r.container)).toBe('Antigravity takes no message mid-turn, so this one runs after the turn.');
    r.unmount();
  });

  it('a message offered to the working turn shows as the person’s message, and says the running turn gets it next', async () => {
    const Column = column([turn(1), turn(2, { state: 'working' })], async () => STEERED('offered', 'pending'));
    const r = await render(<Column />);
    await sendText(r, Column, 'also check the tests');
    const row = r.container.querySelector('.tb.pending');
    expect(row?.querySelector('.bubble')?.textContent).toBe('also check the tests');
    expect(row?.querySelector('.tb-state')?.textContent).toBe('waiting · the running turn gets it at its next step');
    r.unmount();
  });

  // A message offered to the working turn, in a list the test holds.
  const offeredRow = async (stop: (turn: string) => Promise<'stopping' | 'not-running'>, getMessage?: () => Promise<MessageState>) => {
    let pending: Pending[] = [{ key: 'k', prompt: 'also check the tests', state: 'pending', message: 'm_abc', turn: 'T3', turnsAtSend: 2 }];
    const Column = () => (
      <ConvoColumn session={session([turn(1), turn(2, { state: 'working' })])} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} onSend={async () => undefined} onCancelQueued={stop} getMessage={getMessage} onDelivered={async () => false} pending={pending} onPending={(u) => void (pending = u(pending))} keyed />
    );
    const r = await render(<Column />);
    const again = () => act(async () => r.root.render(<Column />));
    const press = async (cls: string) => {
      await act(async () => r.container.querySelector<HTMLButtonElement>(`.tb.pending .${cls}`)!.click());
      await again();
    };
    const row = () => r.container.querySelector('.tb.pending');
    return { r, again, press, row, left: () => pending };
  };

  it.each([['pend-cancel', ''], ['pend-edit', 'also check the tests']])('until the running turn is given it, %s takes it back', async (button, box) => {
    const stop = vi.fn(async () => 'stopping' as const);
    const o = await offeredRow(stop);
    await o.press(button);
    expect(stop).toHaveBeenCalledWith('T3');
    expect(o.left()).toEqual([]);
    expect(o.r.container.querySelector('textarea')!.value).toBe(box);
    o.r.unmount();
  });

  it('one the turn is taking at that moment stays, and says so', async () => {
    const o = await offeredRow(async () => 'not-running');
    await o.press('pend-edit');
    expect(o.row()!.textContent).toContain('The running turn is taking it, so it was not cancelled.');
    expect(o.left()).toHaveLength(1);
    expect(o.r.container.querySelector('textarea')!.value).toBe('');
    o.r.unmount();
  });

  it('once given to the running turn it says so, with no Edit and no Cancel', async () => {
    vi.useFakeTimers();
    const o = await offeredRow(async () => 'stopping', async () => ({ state: 'delivered', deliveredTo: 'T2' }));
    expect(o.row()!.querySelectorAll('button')).toHaveLength(2);
    await act(async () => void (await vi.advanceTimersByTimeAsync(QUEUED_POLL_MS)));
    await o.again();
    expect(o.row()!.querySelector('.tb-state')!.textContent).toBe('given to the running turn');
    expect(o.row()!.querySelectorAll('button')).toHaveLength(0);
    o.r.unmount();
  });

  // The event that says a turn was given a message, as the record holds it.
  const noteEvent = (t: string, message: string, text: string, time?: string) =>
    ev({ session: 's', kind: 'context.added', turn: t, added: [{ kind: 'note', bytes: 1, text, message, from: { kind: 'person' } }], ...(time ? { time } : {}) } as never);

  it('once delivered it leaves the end in the same render that its turn shows it', async () => {
    vi.useFakeTimers();
    let pending: Pending[] = [];
    let notes: SessionNotes = {};
    const turns = [turn(1), turn(2, { state: 'working' })];
    const getMessage = async (): Promise<MessageState> => ({ state: 'delivered', deliveredTo: 'T2' });
    // The first ask fails.
    const onDelivered = vi.fn(async (_s: string, t: string): Promise<boolean> => {
      if (onDelivered.mock.calls.length === 1) throw new Error('busy');
      notes = addNotes(notes, [noteEvent(t, 'm_abc', 'also check the tests')]);
      return false;
    });
    const Column = () => (
      <ConvoColumn session={session(turns)} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} onSend={async () => STEERED('offered', 'pending')} getMessage={getMessage} notes={notes} onDelivered={onDelivered} pending={pending} onPending={(u) => void (pending = u(pending))} keyed />
    );
    const r = await render(<Column />);
    const places = () => [...r.container.querySelectorAll('.bubble')].filter((b) => b.textContent === 'also check the tests').map((b) => (b.closest('.m-steer') ? 'turn' : 'end'));
    await sendText(r, Column, 'also check the tests');
    expect(places()).toEqual(['end']);
    const step = async () => {
      await act(async () => void (await vi.advanceTimersByTimeAsync(QUEUED_POLL_MS)));
      // The first commit alone, before any effect has settled the list.
      await act(async () => {
        flushSync(() => r.root.render(<Column />));
        expect(places()).toHaveLength(1);
      });
    };
    await step();
    expect(onDelivered).toHaveBeenLastCalledWith('s', 'T2');
    expect(places()).toEqual(['end']);
    await step();
    expect(places()).toEqual(['turn']);
    expect(pending).toEqual([]);
    expect(r.container.textContent).not.toMatch(/cancel(l)?ed|delivered to/i);
    r.unmount();
  });

  it('a still-offered message stays when later turns are listed, from a source that keeps no keys', async () => {
    let pending: Pending[] = [{ key: 'k2', prompt: 'and the docs', state: 'pending', turn: 'T4', turnsAtSend: 2 }];
    const Column: React.FC<{ turns: Turn[] }> = ({ turns }) => (
      <ConvoColumn session={session(turns)} selectedTurn={null} onSelectTurn={vi.fn()} agents={AGENTS} pending={pending} onPending={(u) => void (pending = u(pending))} />
    );
    const r = await render(<Column turns={[turn(1), turn(2)]} />);
    await act(async () => r.root.render(<Column turns={[turn(1), turn(2), turn(3)]} />));
    await act(async () => r.root.render(<Column turns={[turn(1), turn(2), turn(3)]} />));
    expect(pending.map((p) => p.state)).toEqual(['pending']);
    r.unmount();
  });

  it.each([[true, []], [false, ['pending']]])('a delivered message leaves the end only when its turn is an earlier one (%s)', async (earlier, left) => {
    vi.useFakeTimers();
    let pending: Pending[] = [{ key: 'k', prompt: 'and the docs', state: 'pending', message: 'm_abc', turn: 'T4', turnsAtSend: 2 }];
    const onDelivered = vi.fn(async () => earlier);
    const Column = () => (
      <ConvoColumn session={session([turn(60)])} older selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} getMessage={async () => ({ state: 'delivered', deliveredTo: 'T2' })} onDelivered={onDelivered} pending={pending} onPending={(u) => void (pending = u(pending))} keyed />
    );
    const r = await render(<Column />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(QUEUED_POLL_MS)));
    expect(pending.map((p) => p.state)).toEqual(left);
    expect(onDelivered).toHaveBeenCalledWith('s', 'T2');
    r.unmount();
  });

  it('a message shows where it was delivered: after the answers its turn had given by then', async () => {
    const at = (s: number) => `2026-12-08T10:00:0${s}Z`;
    const t = turn(2, { reply: 'last', answers: [{ text: 'first', time: at(2) }, { text: 'second', time: at(5) }, { text: 'last', time: at(8) }] });
    const notes = addNotes({}, [noteEvent('T2', 'm_1', 'before', at(1)), noteEvent('T2', 'm_2', 'between', at(4))]);
    const r = await render(<ConvoColumn session={session([t])} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} notes={notes} />);
    const said = [...r.container.querySelectorAll('.m-steer .bubble, .md-reply .md, .m-agent')].map((e) => e.textContent!.replace(/Copy$/, '').trim());
    expect(said.filter((x, i) => x !== said[i - 1])).toEqual(['before', 'first', 'between', 'second', 'last']);
    r.unmount();
  });

  it('a message the working turn did not take waits as any queued message', async () => {
    vi.useFakeTimers();
    const getMessage = vi.fn(async (): Promise<MessageState> => ({ state: 'turn', turn: 'T3' }));
    const Column = column([turn(1), turn(2, { state: 'working' })], async () => STEERED('offered', 'pending'), getMessage);
    const r = await render(<Column />);
    await sendText(r, Column, 'also check the tests');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUED_POLL_MS);
    });
    await act(async () => r.root.render(<Column />));
    expect(r.container.querySelector('.tb.pending.queued')).not.toBeNull();
    r.unmount();
  });

  it('not_supported and too_long say in one line why the message waits', async () => {
    const agy = [turn(1, { agent: 'agy', agentId: 'agy' }), turn(2, { state: 'working', agent: 'agy', agentId: 'agy' })];
    const C1 = column(agy, async () => STEERED('not_supported', 'submitted'));
    const r1 = await render(<C1 />);
    await sendText(r1, C1, 'hi');
    expect(r1.container.querySelector('.tb.pending .tb-state')?.textContent).toBe('submitted · Antigravity takes no message mid-turn, so this one runs after the turn.');
    r1.unmount();
    const C2 = column([turn(1), turn(2, { state: 'working' })], async () => STEERED('too_long', 'submitted'));
    const r2 = await render(<C2 />);
    await sendText(r2, C2, 'hi');
    expect(r2.container.querySelector('.tb.pending .tb-state')?.textContent).toBe('submitted · Too long to give the running turn, so this one runs after it.');
    r2.unmount();
  });

  it('a message sent again that was delivered already waits for its turn to show it', () => {
    expect(sentOf({ state: 'delivered', message: 'm_abc', delivered_to: 'T2' })).toEqual({ message: 'm_abc', steer: undefined, pending: true, given: true });
  });

  it('the live source reads the send answer and the message route', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.includes('/messages/')) return new Response(JSON.stringify({ id: 'm_abc', session: 's', state: 'delivered', delivered_to: 'T2', steer: 'offered' }));
        return new Response(JSON.stringify({ session: 's', turn: 'T3', state: 'pending', message: 'm_abc', steer: 'offered' }), { status: 202 });
      })
    );
    const src = new LiveDataSource({ baseUrl: 'http://x' });
    expect((await src.sendMessage('s', { prompt: 'hi' })).sent).toEqual({ message: 'm_abc', steer: 'offered', pending: true });
    expect(await src.getMessage('s', 'm_abc')).toEqual({ state: 'delivered', deliveredTo: 'T2' });
    expect(urls[1]).toBe('http://x/api/v0/sessions/s/messages/m_abc');
  });

  it('a steer note in a turn shows with its sender and message id', async () => {
    const events = [
      ev({ session: 's', kind: 'turn.started', turn: 'T2', text: 'go', agent: 'claude' }),
      ev({
        session: 's',
        kind: 'context.added',
        turn: 'T2',
        exchange: 'x4',
        added: [
          { kind: 'note', bytes: 20, text: 'also check the tests', note: 7, message: 'm_abc', from: { kind: 'person' } },
          { kind: 'note', bytes: 10, text: 'your folder changed', note: 8 },
          { kind: 'note', bytes: 9, text: 'use main', note: 9, message: 'm_def', from: { kind: 'agent', session: 's9', turn: 't9', agent: 'a_rev' } },
        ],
      } as never),
    ];
    const t = turn(2, { detail: turnDetail(events) });
    const r = await render(<ConvoColumn session={session([turn(1), t])} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} notes={addNotes({}, events)} />);
    const notes = Array.from(r.container.querySelectorAll('.m-steer'));
    expect(notes.map((n) => n.getAttribute('data-message'))).toEqual(['m_abc', null, 'm_def']);
    expect(notes[0].querySelector('.m-origin')?.textContent).toBe('Steer from you · message m_abc');
    expect(notes[0].querySelector('.bubble')?.textContent).toBe('also check the tests');
    // One of AgentBus's own names no message.
    expect(notes[1].querySelector('.m-origin')?.textContent).toBe('Note, sent by AgentBus');
    expect(notes[1].querySelector('.bubble')?.textContent).toBe('your folder changed');
    expect(notes[2].querySelector('.m-origin')?.textContent).toBe('Steer from Reviewer · message m_def');
    r.unmount();
  });
});
