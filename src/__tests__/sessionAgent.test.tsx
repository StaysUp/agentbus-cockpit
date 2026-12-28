// @vitest-environment jsdom
// A session's own agent (0.6.15): POST /api/v0/sessions names the agent the
// chat was started with, and the cockpit reads a session's agent from its
// row (agent, agent_id), never from its turns. A row that names none has none.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ConvoColumn } from '../components/ConvoColumn';
import { LiveDataSource } from '../data/LiveDataSource';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { sessionAgent, takesSessionAgent } from '../data/sessionAgent';
import { startedByYou } from '../data/tree';
import { createEmptyUsage } from '../data/turns';
import { CockpitEvent, DataSource, RunRequest, SavedAgent, SessionDetail, Turn } from '../types';
import { ev, flush, jsonl, render } from './helpers';
import oldest from '../../testdata/sessions-v0.jsonl?raw';
import live from '../../testdata/live-turns-2026-11-07.jsonl?raw';

const BASE = 'http://cockpit.test';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const DESCRIBED = { paths: {}, components: { schemas: { SessionRequest: { properties: { workspace: {}, title: {}, agent: {} } } } } };
const OLDER = { paths: {}, components: { schemas: { SessionRequest: { properties: { workspace: {}, title: {} } } } } };

afterEach(() => vi.unstubAllGlobals());

// A fake service: the description, then sessions and turns as made.
function service(openapi: unknown) {
  const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input).pathname;
      const method = init?.method ?? 'GET';
      calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (path === '/api/v0/openapi.json') return json(openapi);
      if (path === '/api/v0/sessions') return json({ session: 's_new', workspace: 'ws_1' }, 201);
      if (path === '/api/v0/turns') return json({ session: 's_new', turn: 'T1', state: 'working' }, 202);
      return json({ error: 'not here' }, 404);
    })
  );
  return calls;
}
const src = () => new LiveDataSource({ baseUrl: BASE, token: 't' });
const post = (calls: ReturnType<typeof service>, path: string) => calls.filter((c) => c.method === 'POST' && c.path === path);

describe('a new chat sends its agent', () => {
  it('POST /api/v0/sessions names the chat’s agent, and the turn its own', async () => {
    const calls = service(DESCRIBED);
    await src().startInWorkspace('ws_1', { agent: 'shell', sessionAgent: 'ag_builder', prompt: 'ls' });
    expect(post(calls, '/api/v0/sessions')[0].body).toEqual({ workspace: 'ws_1', agent: 'ag_builder' });
    expect(post(calls, '/api/v0/turns')[0].body).toMatchObject({ agent: 'shell', prompt: 'ls' });
  });

  it('the service says whether it takes the agent, from one read of its description', async () => {
    const calls = service(DESCRIBED);
    const s = src();
    expect(await s.takesSessionAgent()).toBe(true);
    expect(await s.steers()).toBe(false);
    expect(calls.filter((c) => c.path === '/api/v0/openapi.json')).toHaveLength(1);
    expect(takesSessionAgent(OLDER)).toBe(false);
  });

  // The whole path: the New session dialog, then a "!" first message.
  const startChat = async (takes: boolean) => {
    const sent: RunRequest[] = [];
    const replay = new ReplayDataSource(jsonl([]));
    const source: DataSource = {
      getSessions: async () => [],
      getTurns: async () => ({ turns: [] }),
      getTurn: (s, t) => replay.getTurn(s, t),
      getHarnesses: async () => [{ name: 'claude', found: true }],
      listAgents: async () => [{ id: 'ag_builder', name: 'Builder', harness: 'claude', access: 'subscription' }],
      createWorkspace: async () => 'ws_fresh',
      takesSessionAgent: async () => takes,
      startInWorkspace: async (_w, req) => {
        sent.push(req);
        return { session: 'fresh', turn: 'Tfresh', state: 'working' as const };
      },
      subscribe: (_cb, onSnapshot) => {
        onSnapshot?.([]);
        return () => {};
      },
    };
    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();
    const set = (sel: string, value: string) => {
      const el = r.container.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement;
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => (r.container.querySelector('#sessions .new-session') as HTMLButtonElement).click());
    await flush();
    await act(async () => set('.new-dialog input[name="folder"]', '/work/fresh'));
    await act(async () => {
      r.container.querySelector('.new-dialog')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    await act(async () => set('#c-reply textarea', '!ls'));
    await act(async () => {
      r.container.querySelector('#c-reply form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    r.unmount();
    return sent;
  };

  it('a chat whose first message is a "!" line gives its session the chat’s agent', async () => {
    const [req] = await startChat(true);
    expect(req).toMatchObject({ agent: 'shell', sessionAgent: 'ag_builder', prompt: 'ls' });
  });

  it('an older service gets no agent on POST /api/v0/sessions, which it would refuse', async () => {
    const [req] = await startChat(false);
    expect(req.agent).toBe('shell');
    expect(req.sessionAgent).toBeUndefined();
    const calls = service(OLDER);
    await src().startInWorkspace('ws_1', { agent: 'ag_builder', prompt: 'hi' });
    expect(post(calls, '/api/v0/sessions')[0].body).toEqual({ workspace: 'ws_1' });
  });
});

const AGENTS: SavedAgent[] = [
  { id: 'ag_builder', name: 'Builder', harness: 'claude', access: 'subscription' },
  { id: 'ag_other', name: 'Other', harness: 'codex', access: 'subscription' },
] as SavedAgent[];
const turn = (id: string, f: Partial<Turn>): Turn =>
  ({ id, turnNumber: 1, sessionId: 'p', startedAt: '2026-12-08T10:00:00Z', prompt: 'x', state: 'completed', usage: null, costUsd: null, costComplete: true, ...f }) as Turn;

describe('the session’s agent is read from its row (was currentAgent)', () => {
  it('the row’s agent_id and agent name the session’s agent', () => {
    expect(sessionAgent({ agent: 'claude', agent_id: 'ag_builder' })).toEqual({ id: 'ag_builder', harness: 'claude' });
    // A command session: shell, and no saved agent.
    expect(sessionAgent({ agent: 'shell' })).toEqual({ id: '', harness: 'shell' });
  });

  it('the message box names the row’s agent, and a new chat whose first turn was a "!" line sends none', async () => {
    const s = {
      id: 'p', title: 'p', agent: 'claude', agent_id: 'ag_builder', turns: 1, usage: createEmptyUsage(), resumable: true,
      turnsList: [turn('T1', { agent: 'shell', prompt: 'ls' })],
    } as unknown as SessionDetail;
    const onSend = vi.fn(async () => undefined);
    const r = await render(
      <ConvoColumn session={s} resumable selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} defaultAgent="ag_other" onSend={onSend} pending={[]} onPending={() => {}} keyed />
    );
    expect(r.container.querySelector('.c-agent')!.getAttribute('data-agent')).toBe('ag_builder');
    // The session has its agent, so the next message names none: it runs on it.
    const box = r.container.querySelector('#c-reply textarea') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'go on');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (r.container.querySelector('#c-reply button.go') as HTMLButtonElement).click());
    await flush();
    expect(onSend).toHaveBeenCalledWith('go on', undefined, expect.any(String));
    r.unmount();
  });
});

describe('a row that names no agent', () => {
  const ran = [turn('T1', { agent: 'claude', agentId: 'ag_builder' })];
  const header = async (row: object) => {
    const s = { id: 'p', title: 'p', started: '2026-12-08T10:00:00Z', turns: 1, usage: createEmptyUsage(), turnsList: ran, ...row } as unknown as SessionDetail;
    const r = await render(<ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} />);
    const text = r.container.querySelector('#c-head .c-agent')?.textContent;
    r.unmount();
    return text;
  };

  it('has none: no other field stands in for it', () => {
    expect(sessionAgent({ agent: '', first_agent: 'claude', first_agent_id: 'ag_other' })).toEqual({ id: '', harness: '' });
    expect(sessionAgent(undefined)).toEqual({ id: '', harness: '' });
  });

  it('the header says so, and does not show the agent of its latest turn', async () => {
    expect(await header({ agent: '' })).toBe('No agent set');
    // Opened before the list names it: nothing is known yet.
    expect(await header({ agent: '', started: '' })).toBe('Agent not known');
    expect(await header({ agent: 'claude', agent_id: 'ag_other' })).toBe('Other');
    // A recorded file from before saved agents names the harness alone.
    expect(await header({ agent: 'claude' })).toBe('Claude Code');
  });
});

describe('a recorded file, which has no service to name the agent', () => {
  const started = (turn: string, agent: string, agent_id?: string) => ev({ session: 's1', kind: 'turn.started', turn, text: 'x', agent, agent_id, folder: '/w' });
  const row = async (events: CockpitEvent[]) => sessionAgent((await new ReplayDataSource(jsonl(events)).getSessions())[0]);

  it('takes it from its session.agent, else from the first turn', async () => {
    const turns = [started('T1', 'claude', 'ag_builder'), started('T2', 'claude', 'ag_other')];
    expect((await row(turns)).id).toBe('ag_builder');
    expect((await row([ev({ session: 's1', kind: 'session.agent', agent: 'claude', agent_id: 'ag_own' }), ...turns])).id).toBe('ag_own');
  });

  it('keeps an unnamed first turn separate from the next agent', async () => {
    const s = await row([
      ev({ kind: 'turn.started', turn: 'T1', text: 'first' }),
      started('T2', 'claude', 'ag_other'),
    ]);
    expect(s).toEqual({ id: '', harness: '' });
  });

  it('keeps a chat that starts with a command, with the recorded owner', async () => {
    const src = new ReplayDataSource(jsonl([
      started('T1', 'shell', 'shell'),
      ev({ kind: 'session.agent', agent: 'claude', agent_id: 'ag_builder' }),
      started('T2', 'claude', 'ag_builder'),
      started('T3', 'shell', 'shell'),
    ]));
    const [s] = await src.getSessions();
    expect(startedByYou(s)).toBe(true);
    expect(sessionAgent(s)).toEqual({ id: 'ag_builder', harness: 'claude' });
    const r = await render(<App dataSource={src} />);
    await flush();
    expect(r.container.querySelector('.c-agent-name')?.textContent).toBe('ag_builder');
    expect(r.container.querySelectorAll('#convo .cmd-turn')).toHaveLength(2);
    r.unmount();
  });

  it('keeps command sessions from 0.6.14 out of Sessions when only the owner id was stored', async () => {
    const src = new ReplayDataSource(jsonl([
      ev({ kind: 'session.agent', agent_id: 'shell' }),
      started('T1', 'shell', 'shell'),
    ]));
    const [s] = await src.getSessions();
    expect(sessionAgent(s)).toEqual({ id: 'shell', harness: 'shell' });
    expect(startedByYou(s)).toBe(false);
  });

  it('only takes the owner and harness from the first session.agent', async () => {
    const s = await row([
      ev({ kind: 'session.agent', agent: 'claude', agent_id: 'ag_builder' }),
      started('T1', 'shell', 'shell'),
      ev({ kind: 'session.agent', agent: 'codex', agent_id: 'ag_other' }),
    ]);
    expect(s).toEqual({ id: 'ag_builder', harness: 'claude' });
  });

  it.each([true, false])('keeps a model turn without a start or agent next to a command (shell first: %s)', async (shellFirst) => {
    const call = [ev({ kind: 'model.requested', turn: 'T', exchange: 'x' }), ev({ kind: 'model.responded', turn: 'T', exchange: 'x' })];
    const command = started('C', 'shell', 'shell');
    const src = new ReplayDataSource(jsonl(shellFirst ? [command, ...call] : [...call, command]));
    const [s] = await src.getSessions();
    expect(startedByYou(s)).toBe(true);
    expect(sessionAgent(s)).toEqual({ id: '', harness: '' });
    expect((await src.getTurns(s.id)).turns).toHaveLength(2);
  });

  it('keeps an older exchange when a later turn has an id, even with a late reply', async () => {
    const src = new ReplayDataSource(jsonl([
      ev({ kind: 'model.requested', exchange: 'x1' }),
      started('x1', 'claude', 'ag_other'),
      ev({ kind: 'model.responded', exchange: 'x1', text: 'first' }),
      ev({ kind: 'turn.completed', exchange: 'x1' }),
    ]));
    const [s] = await src.getSessions();
    expect(sessionAgent(s).id).toBe('');
    const { turns } = await src.getTurns(s.id);
    expect(turns).toHaveLength(2);
    expect(turns[0]).toMatchObject({ reply: 'first', state: 'completed' });
    expect(turns[0].id).not.toBe(turns[1].id);
    expect(turns[1].id).toBe('x1');
  });

  it('recognises a command by the run for that turn, regardless of report order', async () => {
    const run = ev({ kind: 'run.started', turn: 'C', agent: 'shell' });
    const turn = ev({ kind: 'turn.started', turn: 'C', agent_id: 'shell', text: 'ls' });
    for (const pair of [[run, turn], [turn, run]]) {
      const [only] = await new ReplayDataSource(jsonl(pair)).getSessions();
      expect(startedByYou(only)).toBe(false);
      const src = new ReplayDataSource(jsonl([...pair, ev({ kind: 'turn.started', turn: 'T', text: 'hello' })]));
      const [s] = await src.getSessions();
      expect(startedByYou(s)).toBe(true);
      expect(sessionAgent(s).id).toBe('');
      expect((await src.getTurns(s.id)).turns[0].agent).toBe('shell');
    }
  });

  it('the files in testdata name a harness and no saved agent', async () => {
    for (const raw of [oldest, live]) {
      for (const s of await new ReplayDataSource(raw).getSessions()) {
        expect(sessionAgent(s)).toEqual({ id: '', harness: expect.stringMatching(/^(claude|codex)$/) });
      }
    }
  });
});
