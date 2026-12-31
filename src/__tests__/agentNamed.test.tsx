// @vitest-environment jsdom
// Every screen names an agent that left the list by the name it had, else as a
// removed agent, and never by its id. While the list is not read, or could not
// be, it calls no agent removed.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ApiKey } from '../data/apiKeys';
import { CockpitEvent, DataSource, SavedAgent, SessionSummary } from '../types';
import { click, ev, flushTurns, liveReplay, render, unmountAll, until } from './helpers';

const GONE = 'a_00000000000000aa';
const HERE = { id: 'a_00000000000000bb', name: 'Builder', harness: 'claude', access: 'subscription' } as SavedAgent;
const KEY: ApiKey = { id: 'key_00000000000000aa', name: `agent ${GONE}`, agent: GONE, policy: {}, version: 1, inherits: [] };
const UNDER: ApiKey = { id: 'key_00000000000000bb', name: 'ci', policy: {}, version: 1, made_by: KEY.id, inherits: [KEY.id] };

afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
});

// A session of GONE, with a turn it ran, a message it sent and a result of its.
async function open(path: string, service: Partial<DataSource>, agent_name?: string) {
  window.history.replaceState(null, '', path);
  const no = async () => Promise.reject(new Error('no'));
  const live = liveReplay(
    [
      ev({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'hi', agent: 'claude', agent_id: GONE } as Partial<CockpitEvent> & { kind: string }),
      ev({ session: 's1', kind: 'turn.ended', turn: 'T1', state: 'completed' }),
      ev({ session: 's1', kind: 'turn.started', turn: 'T2', text: 'the result', agent: 'claude', agent_id: GONE, origin: { kind: 'result', agent: GONE } } as unknown as Partial<CockpitEvent> & { kind: string }),
      ev({ session: 's1', kind: 'turn.ended', turn: 'T2', state: 'completed' }),
    ],
    { listApiKeys: async () => [KEY, UNDER], ownApiKey: async () => UNDER, createApiKey: no, updateApiKey: no, apiKeyMade: no, listKeySignIns: async () => [], endKeySignIn: no, ...service } as Partial<DataSource>,
  );
  const { getSessions, subscribe } = live.source;
  const named = (list: SessionSummary[]) => list.map((s) => ({ ...s, agent: 'claude', agent_id: GONE, agent_name }));
  live.source.getSessions = async () => named(await getSessions());
  live.source.subscribe = (cb, onSnapshot) => subscribe!(cb, (list) => onSnapshot?.(named(list)));
  const { container: c } = await render(<App dataSource={live.source} />);
  await flushTurns(6);
  return { c, push: async (e: CockpitEvent) => (await act(async () => live.push(e)), await flushTurns(6)) };
}
// All a person reads, less the hovers and an Id row.
const text = (c: HTMLElement) => c.textContent!;
const changed = () => ev({ session: '', kind: 'settings.changed', setting: 'agents', keys: [GONE] });

// Where the cockpit names the agent, on each page.
async function named(service: Partial<DataSource>, agent_name?: string) {
  const { c } = await open('/', service, agent_name);
  await until(() => !!c.querySelector('.tb-agent'), 'the turns');
  const out: Record<string, string | null | undefined> = {
    header: c.querySelector('.c-agent-name')?.textContent,
    turn: c.querySelector('.tb-agent')?.textContent,
    result: c.querySelector('.m-origin b, .reply-card .reply-h b')?.textContent,
    box: c.querySelector<HTMLTextAreaElement>('#input')?.placeholder,
  };
  expect(text(c)).not.toContain(GONE);
  unmountAll();
  const map = await open('/map', service, agent_name);
  out.map = map.c.querySelector('.map-title')?.firstChild?.textContent;
  expect(text(map.c)).not.toContain(GONE);
  unmountAll();
  const keys = await open('/keys', service, agent_name);
  const name = (id: string) => keys.c.querySelector(`[data-key="${id}"] .row-name`)?.textContent;
  out.key = name(KEY.id);
  for (const id of [KEY.id, UNDER.id]) {
    await click(keys.c.querySelector(`[data-key="${id}"]`));
    expect(text(keys.c)).not.toContain(GONE);
  }
  unmountAll();
  return out;
}

describe('an agent that is not in the list', () => {
  it('is named by the name its sessions keep', async () => {
    expect(await named({ listAgents: async () => [HERE] }, 'Scout')).toEqual({ header: 'Scout', turn: 'Scout', result: 'Scout', box: 'Message Scout…', map: 'Scout', key: 'agent Scout' });
  });

  it('is a removed agent when no name is known', async () => {
    const r = 'removed agent';
    expect(await named({ listAgents: async () => [HERE] })).toEqual({ header: r, turn: r, result: r, box: 'Message the agent…', map: r, key: r });
  });

  // The list leaves out an agent this key may not read, and its sessions then carry no
  // name (AgentBus api/agentname.go). GET /agents/{id} is refused with 403, not 404.
  it('is not called removed when it is there and this key may not read it', async () => {
    const got = await named({ listAgents: async () => [HERE], agentMissing: () => Promise.reject(new Error('403')) });
    expect(Object.values(got).join()).not.toMatch(/removed/);
    expect(got).toMatchObject({ header: 'Claude Code', turn: 'Claude Code', result: 'an agent', key: 'an agent' });
  });

  it('is a removed agent when the service says there is none', async () => {
    const r = 'removed agent';
    expect(await named({ listAgents: async () => [HERE], agentMissing: async () => true })).toMatchObject({ header: r, turn: r, result: r, map: r, key: r });
  });

  it.each<[string, () => Promise<SavedAgent[]>]>([
    ['is not read yet', () => new Promise(() => undefined)],
    ['could not be read', () => Promise.reject(new Error('no'))],
  ])('is called nothing wrong while the list %s', async (_what, listAgents) => {
    const got = await named({ listAgents });
    expect(Object.values(got).join()).not.toMatch(/removed/);
    expect(got).toMatchObject({ result: 'an agent', key: 'an agent' });
  });

  it('keeps the name the list had, and is not called removed before the list is read again', async () => {
    let list: () => Promise<SavedAgent[]> = async () => [HERE];
    const { c, push } = await open('/', { listAgents: () => list() });
    const header = () => c.querySelector('.c-agent-name')!.textContent;
    expect(header()).toBe('removed agent');
    // Changed, and the read of it is on its way: it may be there now.
    let answer: (l: SavedAgent[]) => void = () => undefined;
    list = () => new Promise((go) => (answer = go));
    await push(changed());
    expect(header()).toBe('Claude Code');
    await act(async () => answer([HERE, { ...HERE, id: GONE, name: 'Scout' }]));
    expect(header()).toBe('Scout');
    list = async () => [HERE];
    await push(changed());
    expect(header()).toBe('Scout');
    // The id stays where it can be looked up.
    expect(c.querySelector('.c-agent')!.getAttribute('title')).toBe(GONE);
  });
});

it('an automation that names an agent by its id says its name', async () => {
  const { stepWords, startsWords } = await import('../data/automations');
  const { agentNames } = await import('../data/agentNames');
  const { written } = agentNames([HERE]);
  const asks = (agent: string) => stepWords({ id: 'a', uses: 'ask_agent', with: { agent, prompt: 'Go.' } }, {}, undefined, written);
  expect([HERE.id, GONE, 'Writer'].map(asks)).toEqual(['Asks Builder: Go.', 'Asks removed agent: Go.', 'Asks Writer: Go.']);
  const starts = (agent: string) => startsWords({ event: { event: 'turn.completed', filter: { agent } } }, {}, (x) => x, vi.fn(), written);
  expect([HERE.id, GONE, 'Writer'].map(starts)).toEqual(['When Builder finishes', 'When removed agent finishes', 'When Writer finishes']);
});
