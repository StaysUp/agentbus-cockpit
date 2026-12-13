// @vitest-environment jsdom
// The first run's one next step: add an agent, sign it in, start a session.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { freshAgent, installedTools } from '../components/AgentsDialog';
import { NextStep } from '../components/NextStep';
import { nextStep } from '../data/nextStep';
import { Harness, RunnerInfo, SavedAgent, SubscriptionList } from '../types';
import { click, ev, flush, liveReplay, render, unmountAll, until } from './helpers';

const CLAUDE: SavedAgent = { id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' };
const CODEX: SavedAgent = { id: 'codex', name: 'Codex', harness: 'codex', access: 'subscription' };
const subs = (): SubscriptionList => ({ subscriptions: [] });
// One machine, and what it reports of each CLI's own sign-in.
const machines = (claude: boolean, codex = false): RunnerInfo[] => [
  {
    id: 'r1',
    name: 'mac',
    role: 'runner',
    online: true,
    last_seen: '2026-12-06T10:00:00Z',
    labels: [],
    harnesses: [
      { name: 'claude', found: true, login: claude ? 'yes' : 'no' },
      { name: 'codex', found: true, login: codex ? 'yes' : 'no' },
    ],
  },
];

afterEach(unmountAll);

describe('nextStep', () => {
  it('says nothing before the agents are read, and once a session exists', () => {
    expect(nextStep(undefined, subs(), 0)).toBeNull();
    expect(nextStep([CLAUDE], subs(), 1)).toBeNull();
    expect(nextStep([], subs(), 3)).toBeNull();
  });
  it('with no agent, says add one', () => {
    expect(nextStep([], subs(), 0)).toEqual({ kind: 'add-agent' });
    expect(nextStep([], undefined, 0)).toEqual({ kind: 'add-agent' });
  });
  it('waits for the keys and the machines rather than flip from start to sign in', () => {
    expect(nextStep([CLAUDE], undefined, 0, machines(true))).toBeNull();
    expect(nextStep([CLAUDE], subs(), 0, undefined)).toBeNull();
  });
  it('with agents on a plan and no machine signed in, says sign in the first', () => {
    expect(nextStep([CLAUDE, CODEX], subs(), 0, machines(false))).toEqual({ kind: 'sign-in', agent: CLAUDE });
  });
  it('with one signed in on a machine, says start, on that agent', () => {
    expect(nextStep([CLAUDE, CODEX], subs(), 0, machines(false, true))).toEqual({ kind: 'start', agent: CODEX });
  });
  it('asks to bring a signed-in machine online before the first session', async () => {
    const offline = machines(true).map((m) => ({ ...m, online: false }));
    const step = nextStep([CLAUDE], subs(), 0, offline);
    expect(step).toEqual({ kind: 'machine-offline', agent: CLAUDE, machines: ['mac'] });
    const open = vi.fn();
    const r = await render(<NextStep step={step!} onSignIn={open} />);
    expect(r.container.textContent).toContain('Bring mac online to run Claude Code');
    await click(r.container.querySelector('.next-step-go')!);
    expect(open).toHaveBeenCalledWith('claude');
  });
  it('where the service keeps no keys and lists no machines, an agent is taken as able to run', () => {
    expect(nextStep([CLAUDE], null, 0, null)).toEqual({ kind: 'start', agent: CLAUDE });
  });
});

describe('NextStep', () => {
  it('shows the step in the hint look, and its button does it', async () => {
    const add = vi.fn();
    const connect = vi.fn();
    const start = vi.fn();
    const a = await render(<NextStep step={{ kind: 'add-agent' }} onAddAgent={add} />);
    expect(a.container.querySelector('.form-hint')?.textContent).toContain('Add your first agent');
    await click(a.container.querySelector('.next-step-go')!);
    expect(add).toHaveBeenCalled();
    const c = await render(<NextStep step={{ kind: 'sign-in', agent: CLAUDE }} onSignIn={connect} />);
    expect(c.container.querySelector('.form-hint')?.textContent).toContain(
      'Sign in to Claude Code on the machine that runs the turn, then start a session.',
    );
    expect(c.container.querySelector('.form-hint')?.textContent).not.toMatch(/connect/i);
    await click(c.container.querySelector('.next-step-go')!);
    expect(connect).toHaveBeenCalledWith('claude');
    const s = await render(<NextStep step={{ kind: 'start', agent: CODEX }} onNewSession={start} />);
    await click(s.container.querySelector('.next-step-go')!);
    expect(start).toHaveBeenCalledWith('codex');
  });
  it('leaves out a button the source cannot act on', async () => {
    const r = await render(<NextStep step={{ kind: 'add-agent' }} />);
    expect(r.container.querySelector('.next-step-go')).toBeNull();
  });
});

describe('the installed tools on the first run', () => {
  const plan = { kind: 'subscription', label: 'Plan', models: [] };
  const CLAUDE_CLI: Harness = { name: 'claude', found: true, version: '2.1.318', access: [plan] };
  const OPENCODE: Harness = {
    name: 'opencode',
    found: true,
    access: [{ kind: 'openrouter', label: 'OpenRouter', models: ['x-ai/grok-5', 'z-ai/glm-5'] }],
  };

  it('offers only a tool that is installed and can hold an agent', () => {
    const missing: Harness = { ...CLAUDE_CLI, name: 'codex', found: false };
    const off: Harness = { ...CLAUDE_CLI, name: 'gemini', disabled: true };
    const shell: Harness = { name: 'shell', found: true, access: [{ kind: 'none', label: 'None', models: [] }] };
    expect(installedTools([CLAUDE_CLI, missing, off, shell, OPENCODE])).toEqual([CLAUDE_CLI, OPENCODE]);
  });

  it('adds the agent the New agent form starts with', () => {
    expect(freshAgent(CLAUDE_CLI)).toEqual({ name: 'Claude Code', harness: 'claude', access: 'subscription', mode: 'direct' });
    expect(freshAgent(OPENCODE)).toMatchObject({ access: 'openrouter', model: 'x-ai/grok-5' });
  });

  it('adds one with a press, and shows the API words when it fails', async () => {
    const add = vi.fn().mockRejectedValue(new Error('agent name already used'));
    const r = await render(<NextStep step={{ kind: 'add-agent' }} tools={[CLAUDE_CLI]} onAddTool={add} onAddAgent={vi.fn()} />);
    const button = r.container.querySelector('.next-step-tool')!;
    expect(button.textContent).toBe('Add Claude Code 2.1.318');
    expect(r.container.querySelector('.next-step-go')?.textContent).toBe('Add agent');
    await click(button);
    expect(add).toHaveBeenCalledWith(CLAUDE_CLI);
    await until(() => !!r.container.querySelector('[role=alert]'), 'the error');
    expect(r.container.querySelector('[role=alert]')?.textContent).toBe('agent name already used');
    // An agent added another way moves the step on, and the old failure goes with it.
    await act(async () => r.root.render(<NextStep step={{ kind: 'sign-in', agent: CLAUDE }} onAddTool={add} />));
    expect(r.container.querySelector('[role=alert]')).toBeNull();
  });
});

describe('one press in the app', () => {
  it('lists the new agent once when a read of the list already holds it', async () => {
    const saved: SavedAgent = { id: 'a1', name: 'Claude Code', harness: 'claude', access: 'subscription' };
    const claude: Harness = { name: 'claude', found: true, access: [{ kind: 'subscription', label: 'Plan', models: [] }] };
    let agents: SavedAgent[] = [];
    let readFails = false;
    let answer!: (a: SavedAgent) => void;
    const live = liveReplay([], {
      listAgents: async () => {
        if (readFails) throw new Error('offline');
        return agents;
      },
      getHarnesses: async () => [claude],
      createAgent: () => new Promise<SavedAgent>((done) => (answer = done)),
      createWorkspace: async () => 'ws',
      startInWorkspace: async () => ({}) as never,
    });
    const r = await render(<App dataSource={live.source} />);
    await until(() => !!r.container.querySelector('.next-step-tool'), 'the Add button');
    await click(r.container.querySelector('.next-step-tool'));
    // The service saves it and says so on the stream before the POST answers.
    agents = [saved];
    await act(async () => live.push(ev({ session: '', kind: 'settings.changed', setting: 'agents', keys: ['a1'] })));
    await until(() => !!r.container.querySelector('[data-agent="a1"]'), 'the agent read from the list');
    // Then the POST answers, and the next read fails, so nothing tidies up after it.
    readFails = true;
    await act(async () => answer(saved));
    await flush();
    expect(r.container.querySelectorAll('[data-agent="a1"]')).toHaveLength(1);
  });

  it('reads the list again when the save fails, since the service may have saved it', async () => {
    const saved: SavedAgent = { id: 'a1', name: 'Claude Code', harness: 'claude', access: 'subscription' };
    const claude: Harness = { name: 'claude', found: true, access: [{ kind: 'subscription', label: 'Plan', models: [] }] };
    let agents: SavedAgent[] = [];
    const live = liveReplay([], {
      listAgents: async () => agents,
      getHarnesses: async () => [claude],
      // Saved, then the answer is lost on the way back.
      createAgent: async () => {
        agents = [saved];
        throw new Error('Failed to fetch');
      },
      createWorkspace: async () => 'ws',
      startInWorkspace: async () => ({}) as never,
    });
    const r = await render(<App dataSource={live.source} />);
    await until(() => !!r.container.querySelector('.next-step-tool'), 'the Add button');
    await click(r.container.querySelector('.next-step-tool'));
    await until(() => !!r.container.querySelector('[data-agent="a1"]'), 'the saved agent, read again');
    expect(r.container.querySelector('.next-step-tool')).toBeNull();
  });
});
