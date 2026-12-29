// @vitest-environment jsdom
// A session whose own agent was removed says so under the message box before
// anything is typed (#348), and never says it of an agent that may be there.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { LiveDataSource } from '../data/LiveDataSource';
import { DataSource, SavedAgent, SessionSummary } from '../types';
import { ev, flushTurns, liveReplay, render, unmountAll, until } from './helpers';

afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

const S = 's_0123456789abcdef';
const LINE = `This session's agent was removed, so the session takes no more turns. To go on, start a new session and ask its agent to continue from session ${S}.`;
const saved = (id: string): SavedAgent => ({ id, name: id, harness: 'claude', access: 'subscription' });
const BUILDER = saved('a_builder');
const OTHER = saved('a_other');

const why = (c: HTMLElement) => c.querySelector('#c-reply .reply-foot .reply-why')?.textContent ?? null;
const box = (c: HTMLElement) => c.querySelector('#c-reply textarea') as HTMLTextAreaElement;

// The cockpit on one session of agent, with what the service says of the agents.
async function open(service: Pick<DataSource, 'listAgents' | 'agentMissing'>, agent: Partial<SessionSummary> & { agent_id: string } = { agent: 'claude', agent_id: 'a_builder' }) {
  const live = liveReplay(
    [
      ev({ session: S, kind: 'turn.started', turn: 'T1', text: 'hi' }),
      ev({ session: S, kind: 'turn.ended', turn: 'T1', state: 'completed' }),
    ],
    { sendMessage: async () => ({ session: S, turn: 'T2', state: 'working' }), ...service }
  );
  const { getSessions, subscribe } = live.source;
  const named = (list: SessionSummary[]) => list.map((s) => ({ ...s, ...agent, resumable: true }));
  live.source.getSessions = async () => named(await getSessions());
  live.source.subscribe = (cb, onSnapshot) => subscribe!(cb, (list) => onSnapshot?.(named(list)));
  const r = await render(<App dataSource={live.source} />);
  await until(() => !!box(r.container), 'the message box');
  await flushTurns();
  const agentsChanged = async () => {
    await act(async () => live.push(ev({ session: '', kind: 'settings.changed', setting: 'agents', keys: ['a_builder'] })));
    await flushTurns();
  };
  return { c: r.container, agentsChanged };
}

describe('a session whose agent was removed', () => {
  it('says so under the message box as it opens, and the box still takes a command', async () => {
    const { c } = await open({ listAgents: async () => [OTHER], agentMissing: async () => true });
    expect(why(c)).toBe(LINE);
    expect(box(c).disabled).toBe(false);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(c), '!ls');
      box(c).dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect((c.querySelector('#c-reply button.go') as HTMLButtonElement).disabled).toBe(false);
    expect(why(c)).toBe(LINE);
  });

  it('says nothing while the agents are read', async () => {
    const agentMissing = vi.fn(async () => true);
    const { c } = await open({ listAgents: () => new Promise(() => undefined), agentMissing });
    expect(why(c)).toBeNull();
    expect(agentMissing).not.toHaveBeenCalled();
  });

  it('says nothing when the agents could not be read', async () => {
    const { c } = await open({ listAgents: () => Promise.reject(new Error('no')), agentMissing: async () => true });
    expect(why(c)).toBeNull();
  });

  it('says nothing for an agent that is there, and does not ask about it', async () => {
    const agentMissing = vi.fn(async () => true);
    const { c } = await open({ listAgents: async () => [BUILDER], agentMissing });
    expect(why(c)).toBeNull();
    expect(agentMissing).not.toHaveBeenCalled();
  });

  // first_agent only lets the cockpit open a command session first here: it
  // is otherwise reached from the session that asked for it.
  it.each([
    ['a command session', 'shell'],
    ['an agent named by its harness alone', 'claude'],
  ])('says nothing for %s', async (_what, id) => {
    const agentMissing = vi.fn(async () => true);
    const { c } = await open({ listAgents: async () => [OTHER], agentMissing }, { agent: id, agent_id: id, first_agent: 'claude' });
    expect(why(c)).toBeNull();
    expect(agentMissing).not.toHaveBeenCalled();
  });

  it.each([
    ['has', async () => false],
    ['refuses to show', () => Promise.reject(new Error('refused'))],
  ])('says nothing for an agent the list left out that the service %s', async (_what, answer) => {
    const agentMissing = vi.fn(answer);
    const { c } = await open({ listAgents: async () => [OTHER], agentMissing });
    expect(agentMissing).toHaveBeenCalledWith('a_builder');
    expect(why(c)).toBeNull();
  });

  it('follows the live list: removed, back, removed, and a read that failed', async () => {
    let list: () => Promise<SavedAgent[]> = async () => [BUILDER, OTHER];
    const { c, agentsChanged } = await open({ listAgents: () => list(), agentMissing: async () => true });
    expect(why(c)).toBeNull();
    list = async () => [OTHER];
    await agentsChanged();
    expect(why(c)).toBe(LINE);
    list = async () => [BUILDER, OTHER];
    await agentsChanged();
    expect(why(c)).toBeNull();
    list = async () => [OTHER];
    await agentsChanged();
    expect(why(c)).toBe(LINE);
    list = () => Promise.reject(new Error('no'));
    await agentsChanged();
    expect(why(c)).toBeNull();
    list = async () => [OTHER];
    await agentsChanged();
    expect(why(c)).toBe(LINE);
  });
});

describe('GET /api/v0/agents/{id} tells a missing agent from one the key may not read', () => {
  const asks = (status: number, body: unknown) => {
    const fetched = vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetched);
    return { fetched, answer: new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' }).agentMissing('a_builder') };
  };

  it('404 is missing, 200 is there, and a refusal is neither', async () => {
    const gone = asks(404, { error: 'no such agent' });
    expect(await gone.answer).toBe(true);
    expect(gone.fetched.mock.calls[0][0]).toBe('http://cockpit.test/api/v0/agents/a_builder');
    expect(await asks(200, BUILDER).answer).toBe(false);
    await expect(asks(403, { error: 'your key may not', rule: 'forbid getAgent on Agent::Builder' }).answer).rejects.toThrow('your key may not');
    await expect(asks(500, { error: 'the store is busy' }).answer).rejects.toThrow('the store is busy');
  });
});
