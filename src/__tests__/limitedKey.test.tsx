// @vitest-environment jsdom
// The cockpit for a key that sees only its own work (0.8.0): it names no agent it
// does not see as removed, says of no session what it cannot know, links to no
// session it cannot open, and offers no change of another's key. A root key sees
// everything, so for it nothing of this differs.
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { ApiKey } from '../data/apiKeys';
import { CockpitEvent, DataSource, RunnerInfo, SavedAgent, SessionSummary } from '../types';
import { click, ev, factsOf, flushTurns, liveReplay, MachinesView, render, shownSession, unmountAll, until } from './helpers';

const ROOT: ApiKey = { id: 'key_00000000000000a0', name: 'first key', policy: {}, version: 1, inherits: [] };
const ALICE: ApiKey = { id: 'key_00000000000000a1', name: 'alice', policy: {}, version: 1, made_by: ROOT.id, inherits: [ROOT.id] };
const CAROL: ApiKey = { id: 'key_00000000000000a2', name: 'carol', policy: {}, version: 1, made_by: ALICE.id, inherits: [ALICE.id, ROOT.id] };
const BOB: ApiKey = { id: 'key_00000000000000a3', name: 'bob', policy: {}, version: 1, made_by: ROOT.id, inherits: [ROOT.id] };
const HIDDEN = 'a_00000000000000c1';
const OWNS: SavedAgent = { id: 'a_00000000000000c0', name: 'Alice helper', harness: 'claude', access: 'subscription' };
const WHY = "This session's agent was removed, so the session takes no more turns. To go on, start a new session.";
const RESULT = [
  'This message is from AgentBus, not from a person. Work you asked for ended.',
  '',
  '- state: finished',
  '- turn: C1',
  '- session: s_hidden',
].join('\n');

afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
});

const no = async () => Promise.reject(new Error('no'));

// The cockpit as the key me, on a session another key shares: its agent is not
// listed, and a result in it came from a session that is not either.
async function open(path: string, me: ApiKey, row: Partial<SessionSummary> = {}, more: Partial<DataSource> = {}) {
  window.history.replaceState(null, '', path);
  const by = { agent: 'claude', agent_id: HIDDEN } as Partial<CockpitEvent>;
  const live = liveReplay(
    [
      ev({ session: 's_shared', kind: 'turn.started', turn: 'T1', text: 'hi', ...by } as Partial<CockpitEvent> & { kind: string }),
      ev({ session: 's_shared', kind: 'turn.ended', turn: 'T1', state: 'completed' }),
      ev({ session: 's_shared', kind: 'turn.started', turn: 'T2', text: RESULT, ...by, origin: { kind: 'result', session: 's_hidden', turn: 'C1', agent: HIDDEN } } as unknown as Partial<CockpitEvent> & { kind: string }),
      ev({ session: 's_shared', kind: 'turn.ended', turn: 'T2', state: 'completed' }),
    ],
    {
      listAgents: async () => [OWNS],
      sendMessage: async () => ({ session: 's_shared', turn: 'T3', state: 'working' }),
      listApiKeys: async () => [ROOT, ALICE, CAROL, BOB],
      ownApiKey: async () => me,
      createApiKey: no, updateApiKey: no, apiKeyMade: no, listKeySignIns: async () => [], endKeySignIn: no,
      ...more,
    } as Partial<DataSource>,
  );
  const { getSessions, subscribe } = live.source;
  const rows = (list: SessionSummary[]) => list.map((s) => ({ ...s, agent: 'claude', agent_id: HIDDEN, resumable: true, ...row }));
  live.source.getSessions = async () => rows(await getSessions());
  live.source.subscribe = (cb, onSnapshot) => subscribe!(cb, (list) => onSnapshot?.(rows(list)));
  const { container } = await render(<App dataSource={live.source} />);
  await flushTurns();
  return container;
}

const shared = async (...args: [ApiKey, Partial<SessionSummary>?]) => {
  const c = await open('/', ...args);
  await until(() => shownSession(c) === 's_shared' && c.querySelectorAll('.tb').length === 2, 'the shared session');
  await flushTurns();
  return c;
};
const foot = (c: HTMLElement) => c.querySelector('#c-reply .reply-why')?.textContent;
const links = (c: HTMLElement) => c.querySelectorAll('#convo [data-session-link="s_hidden"]').length;

describe('a session another key shares', () => {
  it('has an agent that is not called removed, and may take more turns', async () => {
    const c = await shared(ALICE);
    expect(c.querySelector('.c-agent-name')!.textContent).toBe('Claude Code');
    expect(c.querySelector('.c-agent')!.getAttribute('title')).toBe(HIDDEN);
    expect(c.textContent).not.toMatch(/removed|no more turns/);
    expect(foot(c)).toBeUndefined();
  });

  it('says so where the service says its agent was removed', async () => {
    const c = await shared(ALICE, { resumable: false, why: WHY });
    expect(c.querySelector('.c-agent-name')!.textContent).toBe('removed agent');
    expect(foot(c)).toBe(WHY);
  });

  it('links to no session the key does not see', async () => {
    const c = await shared(ALICE);
    expect(c.querySelector('.reply-card, .m-origin')).not.toBeNull();
    expect(links(c)).toBe(0);
  });

  it('is as it was for a root key', async () => {
    const c = await shared(ROOT);
    expect(c.querySelector('.c-agent-name')!.textContent).toBe('removed agent');
    expect(links(c)).toBe(1);
  });
});

describe('the API keys page', () => {
  const edits = async (me: ApiKey) => {
    const c = await open('/keys', me);
    return [ROOT, ALICE, CAROL, BOB].filter((k) => c.querySelector(`[data-key="${k.id}"] button[aria-label^="Edit"]`)).map((k) => k.name);
  };
  it('offers the change of a policy on the key itself and those below it, as the service allows', async () => {
    expect(await edits(ALICE)).toEqual(['alice', 'carol']);
    unmountAll();
    expect(await edits(ROOT)).toEqual(['first key', 'alice', 'carol', 'bob']);
  });
});

describe('a model key', () => {
  const usedBy = async (me: ApiKey) => {
    const c = await open('/models', me, {}, { listSecrets: async () => [{ name: 'model/openai', set: true }] as never, putSecret: no, removeSecret: no });
    await click(c.querySelector('main .row .row-name'));
    expect(c.querySelector('.info-panel')).not.toBeNull();
    return factsOf(c.querySelector('.info-panel')!).get('Used by')?.textContent;
  };
  it('is said to be used by no agent only for a key that sees every agent', async () => {
    expect(await usedBy(ROOT)).toBe('No agent');
    unmountAll();
    expect(await usedBy(ALICE)).toBeUndefined();
  });
});

describe('a machine', () => {
  const machine = (key_id?: string): RunnerInfo => ({
    id: 'con_0123456789abcdef', name: 'laptop', role: 'runner', online: true, last_seen: '2026-12-31T07:00:00Z', labels: [], harnesses: [], folders: [], key_id,
  });
  const joined = (c: HTMLElement) => factsOf(c.querySelector('.rn-detail')!).get('Joined with')?.textContent;

  it('says which key it joined with, by its name, with a link to it', async () => {
    const c = await open('/machines', ALICE, {}, { listRunners: async () => [machine(BOB.id)] });
    await click(c.querySelector('[data-runner]'));
    expect(joined(c)).toBe(`bob, ${BOB.id}`);
    expect(c.querySelector('.rn-detail a.key-link')!.getAttribute('href')).toBe(`/keys#${BOB.id}`);
  });

  it('gives the id of a key that is not listed, and no row where the service names none', async () => {
    const r = await render(<MachinesView runners={[machine('key_00000000000000ff')]} error={null} keys={[BOB]} />);
    await until(() => !!r.container.querySelector('.rn-detail'), 'the machine');
    expect(joined(r.container)).toBe('key_00000000000000ff');
    unmountAll();
    const none = await render(<MachinesView runners={[machine()]} error={null} />);
    expect(joined(none.container)).toBeUndefined();
  });
});
