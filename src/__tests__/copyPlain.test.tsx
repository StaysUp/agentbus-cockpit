// @vitest-environment jsdom
// An agent and a session of mode copy are plain records, used as any other. The
// session shows the word Copy, as history; the agent shows no mode. What the service refuses is shown in its words.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AgentsColumn, AgentsPage } from '../components/AgentsColumn';
import { SessionPanel } from '../components/SessionPanel';
import { NewSessionDialog } from '../components/NewSessionDialog';
import { startsWithoutWorkspace } from '../data/sessionStart';
import { createEmptyUsage } from '../data/turns';
import { DataSource, SavedAgent, SessionDetail } from '../types';
import { ev, flush, folderInput, liveReplay, optionsOf, render, unmountAll } from './helpers';

const COPIER = { id: 'a_c', name: 'Copier', harness: 'claude', access: 'subscription', mode: 'copy' } as SavedAgent;
const CHIEF = { id: 'a_d', name: 'Chief', harness: 'claude', access: 'subscription', mode: 'direct' } as SavedAgent;
const FOOT = { nav: {} } as never;

afterEach(() => {
  unmountAll();
  window.history.replaceState(null, '', '/');
});

const type = async (el: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = async (form: Element) => {
  await act(async () => void form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await flush();
};

describe('a Copy agent', () => {
  it('shows no mode in the list or on its page, no mark and nothing more to press', async () => {
    const { container: c } = await render(<AgentsColumn agents={[COPIER, CHIEF]} foot={FOOT} />);
    const row = c.querySelector('[data-agent="a_c"]')!;
    expect(row.querySelector('.row-line')!.textContent).toBe('Subscription');
    expect(row.querySelector('[data-state], button.link')).toBeNull();
    unmountAll();
    window.history.replaceState(null, '', '/agents#a_c');
    const page = (await render(<AgentsPage agents={[COPIER, CHIEF]} foot={FOOT} />)).container;
    const pane = page.querySelector('.info-panel')!;
    expect(pane.textContent).toContain('Copier');
    expect(pane.textContent).not.toMatch(/Copy|Mode/);
    expect(pane.querySelector('.form-warn, .notice')).toBeNull();
    expect(page.textContent).not.toMatch(/retired|Switch/);
  });

  it('is picked for a folder as any other', async () => {
    const onStart = vi.fn(async () => {});
    const agents = [COPIER, CHIEF];
    const { container: c } = await render(<NewSessionDialog loadAgents={async () => agents} savedAgents={agents} onStart={onStart} onClose={() => {}} initialAgent="a_c" folders={[]} machines={[]} />);
    expect((await optionsOf(c, 'agent')).map((o) => [o[0], o[2]])).toEqual([['a_c', false], ['a_d', false]]);
    await type(folderInput(c), '/w');
    await submit(c.querySelector('.new-dialog')!);
    expect(onStart).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ agent: 'a_c', folder: '/w' }), undefined);
  });

  it('makes no workspace first, so the service refuses the session itself; only an agent with no mode does', () => {
    const goes = (mode?: SavedAgent['mode']) => startsWithoutWorkspace({ ...CHIEF, mode }, {});
    expect([goes('copy'), goes('direct'), goes(''), goes(undefined)]).toEqual([true, true, false, false]);
  });
});

describe('a Copy session', () => {
  const events = [
    ev({ session: 'c1', kind: 'session.registered', agent: 'claude', folder: '/w' }),
    ev({ session: 'c1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'ask' }),
    ev({ session: 'c1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'answer' }),
    ev({ session: 'c1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
  ];

  it('takes a message as any other, and shows the service’s refusal on it', async () => {
    const words = 'This session works in a copy of your folder, and Copy is retired, so it takes no more turns. Nothing was started and your folder is unchanged.';
    const sendMessage = vi.fn(async () => Promise.reject(Object.assign(new Error(words), { status: 410 })));
    const base = liveReplay(events);
    const rows = async () => (await base.source.getSessions()).map((s) => ({ ...s, workspace: 'ws_1', mode: 'copy' as const, agent_id: 'a_d', resumable: true }));
    const lr = liveReplay(events, { getSessions: rows, sendMessage, listAgents: async () => [CHIEF] } as Partial<DataSource>);
    const subscribe = lr.source.subscribe!;
    lr.source.subscribe = (cb, onSnapshot, onUp) => subscribe(cb, () => void rows().then((l) => onSnapshot?.(l)), onUp);
    const { container: c } = await render(<App dataSource={lr.source} />);
    await flush();
    await flush();
    expect(c.querySelector('.c-where')!.textContent).toBe('Copy');
    expect(c.querySelector('.c-where')!.hasAttribute('title')).toBe(false);
    const input = c.querySelector<HTMLTextAreaElement>('#input')!;
    expect([input.disabled, input.placeholder]).toEqual([false, 'Message Chief…']);
    expect(c.querySelector('.reply-foot')).toBeNull();
    await type(input, 'go on');
    await submit(c.querySelector('#c-reply form')!);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(c.querySelector('.tb.pending.failed .form-error')!.textContent).toBe(words);
  });

  it('its panel says the mode as the word alone', async () => {
    const session = { id: 'c1', title: 'c1', agent: 'claude', mode: 'copy', turns: 0, turnsList: [], usage: createEmptyUsage() } as unknown as SessionDetail;
    const { container: c } = await render(<SessionPanel session={session} agentName="Chief" onSelectTurn={() => {}} />);
    expect(c.querySelector('.sess-kvs')!.textContent).toMatch(/ModeCopy$/);
    expect(c.querySelector('.sess-kvs svg, .sess-kvs [title*="retired"]')).toBeNull();
  });
});
