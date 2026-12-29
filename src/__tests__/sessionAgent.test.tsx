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
import { sessionAgent } from '../data/sessionAgent';
import { startedByYou } from '../data/tree';
import { createEmptyUsage } from '../data/turns';
import { CockpitEvent, DataSource, RunRequest, SavedAgent, SessionDetail, Turn } from '../types';
import { ev, flush, jsonl, openSession, render } from './helpers';
import oldest from '../../testdata/sessions-v0.jsonl?raw';
import live from '../../testdata/live-turns-2026-11-07.jsonl?raw';

const BASE = 'http://cockpit.test';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

// A fake service: sessions and turns as made.
function service() {
  const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input).pathname;
      const method = init?.method ?? 'GET';
      calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : {} });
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
    const calls = service();
    await src().startInWorkspace('ws_1', { agent: 'shell', sessionAgent: 'ag_builder', prompt: 'ls' });
    expect(post(calls, '/api/v0/sessions')[0].body).toEqual({ workspace: 'ws_1', agent: 'ag_builder' });
    expect(post(calls, '/api/v0/turns')[0].body).toMatchObject({ agent: 'shell', prompt: 'ls' });
  });

  // The whole path: the New session dialog, then a "!" first message.
  const startChat = async () => {
    const sent: RunRequest[] = [];
    const replay = new ReplayDataSource(jsonl([]));
    const source: DataSource = {
      getSessions: async () => [],
      getTurns: async () => ({ turns: [] }),
      getTurn: (s, t) => replay.getTurn(s, t),
      getHarnesses: async () => [{ name: 'claude', found: true }],
      listAgents: async () => [{ id: 'ag_builder', name: 'Builder', harness: 'claude', access: 'subscription' }],
      createWorkspace: async () => 'ws_fresh',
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
    const [req] = await startChat();
    expect(req).toMatchObject({ agent: 'shell', sessionAgent: 'ag_builder', prompt: 'ls' });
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

  it('recovers the harness of a saved agent recorded by id alone in 0.6.14', async () => {
    const [s] = await new ReplayDataSource(jsonl([
      ev({ kind: 'session.agent', agent_id: 'ag_b' }),
      started('T', 'claude', 'ag_b'),
    ])).getSessions();
    expect(sessionAgent(s)).toEqual({ id: 'ag_b', harness: 'claude' });
    expect(s).toMatchObject({ first_agent_id: 'ag_b', first_agent: 'claude' });
  });

  it('uses the latest matching turn by seq, even if it precedes the owner in the file', async () => {
    const s = await row([
      { ...started('T2', 'claude', 'ag_b'), seq: 3 },
      { ...started('T1', 'codex', 'ag_b'), seq: 1 },
      ev({ kind: 'session.agent', agent_id: 'ag_b', seq: 2 }),
      started('T3', ' ', 'ag_b'),
    ]);
    expect(s).toEqual({ id: 'ag_b', harness: 'claude' });
  });

  it('never borrows a missing harness from a probe, another agent, a run or a later owner', async () => {
    const s = await row([
      ev({ kind: 'session.agent', agent_id: 'ag_b' }),
      { ...started('P', 'claude', 'ag_b'), probe: true },
      started('T', 'claude', 'ag_other'),
      ev({ kind: 'run.started', agent: 'claude', agent_id: 'ag_b' }),
      ev({ kind: 'session.agent', agent: 'claude', agent_id: 'ag_b' }),
    ]);
    expect(s).toEqual({ id: 'ag_b', harness: '' });
  });

  it('only takes the owner and harness from the first session.agent', async () => {
    const s = await row([
      ev({ kind: 'session.agent', agent: 'claude', agent_id: 'ag_builder' }),
      started('T1', 'shell', 'shell'),
      started('T2', 'codex', 'ag_builder'),
      ev({ kind: 'session.agent', agent: 'codex', agent_id: 'ag_other' }),
    ]);
    expect(s).toEqual({ id: 'ag_builder', harness: 'claude' });
  });

  it.each([true, false])('keeps both turns without a session.agent and stops at the first (shell first: %s)', async (shellFirst) => {
    const command = started('C', 'shell', 'shell');
    const chat = started('T', 'claude', 'ag_b');
    const events = shellFirst ? [command, chat] : [chat, command];
    const src = new ReplayDataSource(jsonl(events));
    const [s] = await src.getSessions();
    expect(startedByYou(s)).toBe(true);
    expect(sessionAgent(s)).toEqual(shellFirst ? { id: '', harness: '' } : { id: 'ag_b', harness: 'claude' });
    const { turns } = await src.getTurns(s.id);
    expect(turns).toMatchObject(events.map((e) => ({ id: e.turn, agent: e.agent, agentId: e.agent_id })));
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

  it.each([true, false])('keeps a legacy exchange and its late reply separate from a turn with the same id (id first: %s)', async (idFirst) => {
    const request = ev({ kind: 'model.requested', exchange: 'x1' });
    const identified = started('x1', 'claude', 'ag_other');
    const src = new ReplayDataSource(jsonl([
      ...(idFirst ? [identified, request] : [request, identified]),
      ev({ kind: 'model.responded', exchange: 'x1', text: 'first' }),
      ev({ kind: 'turn.completed', exchange: 'x1' }),
    ]));
    const [s] = await src.getSessions();
    expect(sessionAgent(s).id).toBe(idFirst ? 'ag_other' : '');
    const { turns } = await src.getTurns(s.id);
    expect(turns).toHaveLength(2);
    expect(turns[idFirst ? 1 : 0]).toMatchObject({ modelCalls: 1, reply: 'first', state: 'completed' });
    expect(turns[idFirst ? 0 : 1]).toMatchObject({ id: 'x1', modelCalls: 0, state: 'working' });
    expect(turns[0].id).not.toBe(turns[1].id);
  });

  it('keeps a pending request without a turn id between two identified turns', async () => {
    const src = new ReplayDataSource(jsonl([
      started('A', 'claude', 'ag_b'),
      ev({ kind: 'model.requested', exchange: 'old' }),
      started('B', 'codex', 'ag_other'),
    ]));
    expect((await src.getTurns('s1')).turns).toMatchObject([
      { id: 'A', modelCalls: 0 },
      { id: 'old', modelCalls: 1, state: 'working' },
      { id: 'B', modelCalls: 0 },
    ]);
  });

  it('keeps a late reply with its request even when neither turn has an id', async () => {
    const src = new ReplayDataSource(jsonl([
      ev({ kind: 'model.requested', exchange: 'old' }),
      ev({ kind: 'turn.started', exchange: 'new', text: 'next' }),
      ev({ kind: 'model.responded', exchange: 'old', text: 'first' }),
      ev({ kind: 'turn.completed', exchange: 'old' }),
    ]));
    expect((await src.getTurns('s1')).turns).toMatchObject([
      { id: 'old', reply: 'first', state: 'completed' },
      { id: 'new', prompt: 'next', state: 'working' },
    ]);
  });

  it.each([true, false])('a probe and a stray reply without a turn id start no turn (mixed ids: %s)', async (mixed) => {
    const src = new ReplayDataSource(jsonl([
      ev({ kind: 'model.requested', exchange: 'q', probe: true }),
      ev({ kind: 'model.responded', exchange: 'q', probe: true }),
      ...(mixed ? [started('T', 'claude', 'ag_b')] : []),
      ev({ kind: 'model.responded', exchange: 'stray' }),
    ]));
    const { turns } = await src.getTurns('s1');
    expect(turns.map((t) => t.id)).toEqual(mixed ? ['T'] : []);
  });

  const usage = { input_tokens: 7, output_tokens: 3 };
  const reply = (turn?: string) => ev({ kind: 'model.responded', exchange: 'x', ...(turn ? { turn } : {}), text: 'answer', usage });
  const recorded = async (events: CockpitEvent[]) => (await openSession(new ReplayDataSource(jsonl(events)), 's1'))!;

  it('keeps a legacy reply recorded before its request, including the tokens', async () => {
    const response = reply();
    const request = ev({ kind: 'model.requested', exchange: 'x' });
    const s = await recorded([response, request]);
    expect(s.turnsList).toMatchObject([{ id: 'x', reply: 'answer', usage }]);
    expect(s.turnsList[0].detail!.events.map((e) => e.id)).toEqual([response.id, request.id]);
    expect(s.usage).toMatchObject(usage);
  });

  it('keeps an early unnumbered reply with the matching start and request', async () => {
    const s = await recorded([
      reply(),
      ev({ kind: 'turn.started', exchange: 'x', text: 'first' }),
      ev({ kind: 'model.requested', exchange: 'x' }),
      ev({ kind: 'turn.completed', exchange: 'x' }),
    ]);
    expect(s.turnsList).toMatchObject([{ id: 'x', prompt: 'first', reply: 'answer', usage, state: 'completed' }]);
  });

  it('a reply alone cannot create a turn even when it carries a turn id', async () => {
    expect((await recorded([reply('Z')])).turnsList).toEqual([]);
  });

  it.each([true, false])('a stray reply leaves a command session out of Sessions (reply first: %s)', async (first) => {
    const command = started('C', 'shell', 'shell');
    const stray = ev({ kind: 'model.responded', turn: 'Z' });
    const s = await recorded(first ? [stray, command] : [command, stray]);
    expect(s.turnsList).toMatchObject([{ id: 'C', agent: 'shell', modelCalls: 0 }]);
    expect(startedByYou(s)).toBe(false);
  });

  it.each(['reply', 'request'])('keeps both sides of an exchange when only the %s has a turn id', async (tagged) => {
    const request = ev({ kind: 'model.requested', exchange: 'x', turn: tagged === 'request' ? 'A' : undefined });
    const response = reply(tagged === 'reply' ? 'A' : undefined);
    const other = started('T', 'claude', 'ag_other');
    for (const [first, last] of [[request, response], [response, request]]) {
      const s = await recorded([first, other, last]);
      expect(s.turnsList).toMatchObject([
        { id: 'A', modelCalls: 1, reply: 'answer', usage },
        { id: 'T', modelCalls: 0, usage: null },
      ]);
      const [a, t] = s.turnsList;
      expect(a.detail!.events.map((e) => [e.id, e.turn])).toEqual([[first.id, first.turn], [last.id, last.turn]]);
      expect(t.detail!.events.map((e) => e.id)).toEqual([other.id]);
      expect(s.usage).toMatchObject(usage);
    }
  });

  it.each([true, false])('keeps the completion with the tagged request across another turn (legacy neighbour: %s)', async (legacy) => {
    const next = legacy
      ? [ev({ kind: 'turn.started', exchange: 'y' }), ev({ kind: 'model.requested', exchange: 'y' })]
      : [started('T', 'claude', 'ag_other')];
    const request = ev({ kind: 'model.requested', exchange: 'x', turn: 'A' });
    const answer = reply();
    const end = ev({ kind: 'turn.completed', exchange: 'x' });
    const s = await recorded([request, ...next, answer, end]);
    expect(s.turnsList).toMatchObject([
      { id: 'A', state: 'completed', reply: 'answer', usage, detail: { events: [request, answer, end] } },
      { id: legacy ? 'y' : 'T', state: 'working', detail: { events: next } },
    ]);
  });

  it('keeps a legacy start with its request when only the late reply names the turn', async () => {
    const start = ev({ kind: 'turn.started', exchange: 'x', text: 'first' });
    const request = ev({ kind: 'model.requested', exchange: 'x' });
    const answer = reply('A');
    const end = ev({ kind: 'turn.completed', exchange: 'x' });
    const s = await recorded([start, request, started('T', 'claude'), answer, end]);
    expect(s.turnsList).toMatchObject([
      { id: 'A', state: 'completed', prompt: 'first', reply: 'answer', usage, detail: { events: [start, request, answer, end] } },
      { id: 'T', state: 'working' },
    ]);
  });

  it.each(['rec-chat', 'rec-tools'])('preserves %s with a turn id on just one event', async (id) => {
    const events = oldest.trim().split('\n').map((line) => JSON.parse(line) as CockpitEvent).filter((e) => e.session === id);
    const read = async (rows: CockpitEvent[]) => (await openSession(new ReplayDataSource(jsonl(rows)), id))!.turnsList;
    const original = await read(events);
    expect(original).toHaveLength(id === 'rec-chat' ? 1 : 2);
    for (const tagged of events) {
      const rows = events.map((e, i) => ({ ...e, seq: i + 1, turn: e === tagged ? 'A' : undefined }));
      const turns = await read(rows.reverse());
      expect(turns).toMatchObject(original.map((t) => ({
        id: t.detail!.events.some((e) => e.id === tagged.id) ? 'A' : t.id,
        state: 'completed', prompt: t.prompt, reply: t.reply, usage: t.usage, modelCalls: t.modelCalls,
        detail: { events: t.detail!.events.map((e) => ({ id: e.id })) },
      })));
    }
  });

  it('never pairs a reply across two explicit turn ids', async () => {
    const request = ev({ kind: 'model.requested', turn: 'A', exchange: 'x' });
    const response = reply('B');
    const [a, b] = (await recorded([request, started('B', 'claude'), response])).turnsList;
    expect(a.detail!.modelCalls[0].responded).toBeUndefined();
    expect(a.usage).toBeNull();
    expect(b.detail!.events[1].id).toBe(response.id);
    expect(b.usage).toMatchObject(usage);
  });

  it('ignores probes and tool events when matching model calls in sequence order', async () => {
    const request = ev({ kind: 'model.requested', turn: 'A', exchange: 'x', seq: 1 });
    const tool = ev({ kind: 'tool.requested', turn: 'T', exchange: 'x', tool_id: 'tool', seq: 2 });
    const check = { ...reply('P'), seq: 3, probe: true };
    const response = { ...reply(), seq: 4 };
    const s = await recorded([response, check, tool, request]);
    expect(s.turnsList).toMatchObject([
      { id: 'A', reply: 'answer', usage, detail: { events: [request, response] } },
      { id: 'T', usage: null, detail: { events: [tool] } },
    ]);
    expect(s.usage).toMatchObject(usage);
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
