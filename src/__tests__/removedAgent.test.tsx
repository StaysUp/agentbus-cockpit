// @vitest-environment jsdom
// A session whose own agent was removed says so under the message box before
// anything is typed (#348), and never says it of an agent that may be there.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { LiveDataSource } from '../data/LiveDataSource';
import { CockpitEvent, DataSource, SavedAgent, SessionSummary } from '../types';
import { click, ev, flushTurns, liveReplay, render, unmountAll, until } from './helpers';

afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

const S = 's_0123456789abcdef';
const LINE = `This session's agent was removed, so the session takes no more turns. To go on, start a new session and ask its agent to continue from session ${S}.`;
// What stands there with a service that gives no why (before 0.7.8).
const NEUTRAL = 'This session takes no more turns.';
const saved = (id: string): SavedAgent => ({ id, name: id, harness: 'claude', access: 'subscription' });
const BUILDER = saved('a_builder');
const OTHER = saved('a_other');

const why = (c: HTMLElement) => c.querySelector('#c-reply .reply-foot .reply-why')?.textContent ?? null;
const box = (c: HTMLElement) => c.querySelector('#c-reply textarea') as HTMLTextAreaElement;

// The cockpit on one session of agent, with what the service says of the agents.
// words is the why its row has then, if any.
async function open(service: Partial<DataSource>, agent: Partial<SessionSummary> & { agent_id: string } = { agent: 'claude', agent_id: 'a_builder' }, words: () => string | undefined = () => undefined) {
  const live = liveReplay(
    [
      ev({ session: S, kind: 'turn.started', turn: 'T1', text: 'hi' }),
      ev({ session: S, kind: 'turn.ended', turn: 'T1', state: 'completed' }),
    ],
    { sendMessage: async () => ({ session: S, turn: 'T2', state: 'working' }), ...service }
  );
  const { getSessions, subscribe } = live.source;
  const named = (list: SessionSummary[]) => list.map((s) => ({ ...s, ...agent, resumable: !words(), ...(words() ? { why: words() } : {}) }));
  live.source.getSessions = async () => named(await getSessions());
  live.source.subscribe = (cb, onSnapshot) => subscribe!(cb, (list) => onSnapshot?.(named(list)));
  const r = await render(<App dataSource={live.source} />);
  await until(() => !!box(r.container), 'the message box');
  await flushTurns();
  const push = async (e: CockpitEvent) => {
    await act(async () => live.push(e));
    await flushTurns();
  };
  const agentsChanged = () => push(ev({ session: '', kind: 'settings.changed', setting: 'agents', keys: ['a_builder'] }));
  return { c: r.container, agentsChanged, push };
}

describe('a session whose agent was removed', () => {
  it('says so under the message box as it opens, and the box still takes a command', async () => {
    const { c } = await open({ listAgents: async () => [OTHER], agentMissing: async () => true });
    expect(why(c)).toBe(NEUTRAL);
    expect(box(c).disabled).toBe(false);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(c), '!ls');
      box(c).dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect((c.querySelector('#c-reply button.go') as HTMLButtonElement).disabled).toBe(false);
    expect(why(c)).toBe(NEUTRAL);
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
    expect(why(c)).toBe(NEUTRAL);
    list = async () => [BUILDER, OTHER];
    await agentsChanged();
    expect(why(c)).toBeNull();
    list = async () => [OTHER];
    await agentsChanged();
    expect(why(c)).toBe(NEUTRAL);
    list = () => Promise.reject(new Error('no'));
    await agentsChanged();
    expect(why(c)).toBeNull();
    list = async () => [OTHER];
    await agentsChanged();
    expect(why(c)).toBe(NEUTRAL);
  });
});

describe('a message to a removed agent says why once', () => {
  const refusal = (words: string, status: number) => async () => Promise.reject(Object.assign(new Error(words), { status }));
  const times = (c: HTMLElement, words: string) => c.querySelector('#convo')!.textContent!.split(words).length - 1;
  const rowOf = (c: HTMLElement) => c.querySelector('.tb.pending.failed');
  const actions = (c: HTMLElement) => [...rowOf(c)!.querySelectorAll('button')].map((b) => b.textContent);
  const send = async (c: HTMLElement, text: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(c), text);
      box(c).dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(c.querySelector('#c-reply button.go'));
    await flushTurns();
  };

  it('with the agents read: under the box, and the message keeps Edit and Dismiss', async () => {
    const { c } = await open({ listAgents: async () => [OTHER], agentMissing: async () => true, sendMessage: refusal(LINE, 403) }, undefined, () => LINE);
    await send(c, 'go on');
    expect(rowOf(c)!.querySelector('.form-error')).toBeNull();
    expect(actions(c)).toEqual(['Edit', 'Dismiss']);
    expect(times(c, LINE)).toBe(1);
  });

  it('before the page knows: on the message, and it moves under the box once the agents are read', async () => {
    let list: () => Promise<SavedAgent[]> = async () => [BUILDER];
    let words: string | undefined;
    const { c, agentsChanged } = await open({ listAgents: () => list(), agentMissing: async () => true, sendMessage: refusal(LINE, 403) }, undefined, () => words);
    await send(c, 'go on');
    expect(rowOf(c)!.querySelector('.form-error')!.textContent).toBe(LINE);
    expect(why(c)).toBeNull();
    list = async () => [OTHER];
    words = LINE;
    await agentsChanged();
    expect(rowOf(c)!.querySelector('.form-error')).toBeNull();
    expect(why(c)).toBe(LINE);
    expect(times(c, LINE)).toBe(1);
  });

  it('a message that was queued as the agent was removed keeps its own words, which are not those under the box', async () => {
    const ended = 'its agent was removed before this turn started; send it to another agent';
    const { c } = await open({
      listAgents: async () => [OTHER],
      agentMissing: async () => true,
      sendMessage: async () => ({ session: S, turn: 'T2', state: 'submitted' }),
      queuedTurn: async () => ({ ended: true, failed: true, why: ended }),
    }, undefined, () => LINE);
    await send(c, 'go on');
    await until(() => !!rowOf(c), 'the message that did not run');
    expect(rowOf(c)!.querySelector('.form-error')!.textContent).toBe(ended);
    expect(actions(c)).toEqual(['Edit', 'Dismiss']);
    expect(why(c)).toBe(LINE);
  });

  it('though the agents cannot be read: the same words are never there twice', async () => {
    const { c } = await open({ listAgents: () => Promise.reject(new Error('no')), sendMessage: refusal(LINE, 403) }, undefined, () => LINE);
    await send(c, 'go on');
    expect(rowOf(c)!.querySelector('.form-error')).toBeNull();
    expect(times(c, LINE)).toBe(1);
  });

  it('with a service that gives no why: on the message, the one place that has it', async () => {
    const { c } = await open({ listAgents: async () => [OTHER], agentMissing: async () => true, sendMessage: refusal(LINE, 403) });
    await send(c, 'go on');
    expect(rowOf(c)!.querySelector('.form-error')!.textContent).toBe(LINE);
    expect(why(c)).toBe(NEUTRAL);
  });

  it('and a removed machine’s sessions read their why at once', async () => {
    let words: string | undefined;
    const { c, push } = await open({ listAgents: async () => [BUILDER] }, undefined, () => words);
    expect(why(c)).toBeNull();
    words = 'its machine was removed';
    await push(ev({ session: '', kind: 'runner.removed' }));
    expect(why(c)).toBe(words);
  });

  it.each([
    ['a command, which runs without the agent', '!ls', 'your key may not run commands', 403],
    ['a message refused for the limits of a key', 'go on', 'your key may not start turns', 403],
    ['a message whose send failed for something else', 'go on', 'the store is busy', 500],
  ])('and hides no other reason: %s', async (_what, text, words, status) => {
    const { c } = await open({ listAgents: async () => [OTHER], agentMissing: async () => true, sendMessage: refusal(words, status) }, undefined, () => LINE);
    await send(c, text);
    expect(rowOf(c)!.querySelector('.form-error')!.textContent).toBe(words);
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
