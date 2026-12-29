// @vitest-environment jsdom
// A session whose saved agent was removed takes no more agent turns (#348).
// The cockpit says so under the message box as soon as the session opens,
// before anything is typed, while keeping the box open for "!" commands and
// offering no fork or continue button.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ConvoColumn } from '../components/ConvoColumn';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { sessionAgentRemoved } from '../data/sessionAgent';
import { createEmptyUsage } from '../data/turns';
import { CockpitEvent, DataSource, SavedAgent, SessionDetail, SessionSummary, Turn } from '../types';
import { flush, jsonl, render, unmountAll } from './helpers';

const AGENTS: SavedAgent[] = [
  { id: 'ag_builder', name: 'Builder', harness: 'claude', access: 'subscription' },
  { id: 'ag_other', name: 'Other', harness: 'codex', access: 'subscription' },
] as SavedAgent[];

function turn(fields: Partial<Turn> = {}): Turn {
  return {
    id: 'T1',
    turnNumber: 1,
    sessionId: 's_abc123',
    startedAt: '2026-12-28T10:00:00Z',
    prompt: 'check the build',
    agent: 'claude',
    agentId: 'ag_gone',
    state: 'completed',
    usage: null,
    costUsd: null,
    costComplete: true,
    ...fields,
  } as Turn;
}

function session(fields: Partial<SessionDetail> & { agent_id?: string } = {}, turns: Turn[] = [turn()]): SessionDetail {
  return {
    id: 's_abc123',
    title: 'Fix deploy',
    agent: 'claude',
    agent_id: 'ag_gone',
    resumable: true,
    turns: turns.length,
    turnsList: turns,
    usage: createEmptyUsage(),
    ...fields,
  } as unknown as SessionDetail;
}

async function type(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit(container: HTMLElement) {
  await act(async () => {
    container.querySelector('#c-reply form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

const EXPECTED =
  "This session's agent was removed, so the session takes no more turns. To go on, start a new session and ask its agent to continue from session s_abc123.";

afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
});

describe('sessionAgentRemoved', () => {
  it('identifies removed saved agents across modern and older session shapes without false positives', () => {
    expect(sessionAgentRemoved({ agent: 'claude', agent_id: 'ag_gone' }, [], AGENTS)).toBe(true);
    expect(sessionAgentRemoved({ agent: 'claude', agent_id: 'ag_gone' }, [], [])).toBe(true);
    expect(sessionAgentRemoved({ agent: 'claude', agent_id: 'ag_builder' }, [], AGENTS)).toBe(false);
    expect(sessionAgentRemoved({ agent: 'claude', agent_id: 'ag_gone' }, [], undefined)).toBe(false);
    expect(sessionAgentRemoved({ agent: 'shell' }, [turn({ agentId: 'ag_gone' })], AGENTS)).toBe(false);
    expect(sessionAgentRemoved({ agent: 'claude', first_agent_id: 'ag_gone' }, [], AGENTS)).toBe(true);
    expect(sessionAgentRemoved({ agent: 'claude' }, [turn({ agentId: 'ag_gone' }), turn({ agent: 'shell', agentId: undefined })], AGENTS)).toBe(true);
    expect(sessionAgentRemoved({ agent: 'claude' }, [turn({ agent: 'claude', agentId: undefined })], AGENTS)).toBe(false);
    expect(sessionAgentRemoved({ agent: 'ag_gone' }, [], AGENTS)).toBe(false);
  });
});

describe('removed session agent notice (#348)', () => {
  it('shows the notice under the message box as soon as the session opens, keeps the box open for "!", and adds no fork/continue button', async () => {
    const onSend = vi.fn(async () => ({ session: 's_abc123', turn: 't_bang', state: 'submitted' as const }));
    const r = await render(
      <ConvoColumn
        session={session()}
        resumable
        selectedTurn={null}
        onSelectTurn={() => {}}
        onSend={onSend}
        agents={AGENTS}
      />
    );

    const why = r.container.querySelector('#c-reply .reply-why');
    expect(why?.textContent).toBe(EXPECTED);
    expect(why?.querySelector('code')?.textContent).toBe('s_abc123');
    // No button to fork or continue with another agent in the reply area.
    expect(r.container.querySelectorAll('#c-reply .reply-foot button, #c-reply .reply-foot a')).toHaveLength(0);

    // The message box stays open and a typed "!" command still runs on shell.
    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    expect(input.disabled).toBe(false);
    await type(input, '!pwd');
    const go = r.container.querySelector('#c-reply button.go') as HTMLButtonElement;
    expect(go.disabled).toBe(false);
    await submit(r.container);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]).toEqual(['pwd', 'shell', expect.any(String)]);
  });

  it('also shows when the saved agents list is empty after removing the only agent', async () => {
    const r = await render(
      <ConvoColumn
        session={session()}
        resumable
        selectedTurn={null}
        onSelectTurn={() => {}}
        onSend={async () => undefined}
        agents={[]}
      />
    );
    expect(r.container.querySelector('#c-reply .reply-why')?.textContent).toBe(EXPECTED);
  });

  it('shows on an older service whose row has first_agent_id or turn.agentId without row.agent_id', async () => {
    const sFirst = session({ agent_id: undefined, first_agent_id: 'ag_gone' }, [turn({ agentId: undefined })]);
    const r1 = await render(
      <ConvoColumn session={sFirst} resumable selectedTurn={null} onSelectTurn={() => {}} onSend={async () => undefined} agents={AGENTS} />
    );
    expect(r1.container.querySelector('#c-reply .reply-why')?.textContent).toBe(EXPECTED);
    r1.unmount();

    const sTurn = session({ agent_id: undefined }, [turn({ agentId: 'ag_gone' }), turn({ id: 'T2', turnNumber: 2, agent: 'shell', agentId: undefined })]);
    const r2 = await render(
      <ConvoColumn session={sTurn} resumable selectedTurn={null} onSelectTurn={() => {}} onSend={async () => undefined} agents={AGENTS} />
    );
    expect(r2.container.querySelector('#c-reply .reply-why')?.textContent).toBe(EXPECTED);
  });

  it('stays hidden when the agent is still saved, while agents are unloaded, for a shell session, or for a bare-harness session', async () => {
    // Saved agent still present.
    const rSaved = await render(
      <ConvoColumn
        session={session({ agent_id: 'ag_builder' }, [turn({ agentId: 'ag_builder' })])}
        resumable
        selectedTurn={null}
        onSelectTurn={() => {}}
        onSend={async () => undefined}
        agents={AGENTS}
      />
    );
    expect(rSaved.container.querySelector('#c-reply .reply-why')).toBeNull();
    rSaved.unmount();

    // Agents list not loaded yet (undefined).
    const rLoading = await render(
      <ConvoColumn
        session={session()}
        resumable
        selectedTurn={null}
        onSelectTurn={() => {}}
        onSend={async () => undefined}
        agents={undefined}
      />
    );
    expect(rLoading.container.querySelector('#c-reply .reply-why')).toBeNull();
    rLoading.unmount();

    // Command-only (shell) session.
    const rShell = await render(
      <ConvoColumn
        session={session({ agent: 'shell', agent_id: undefined }, [turn({ agent: 'shell', agentId: undefined })])}
        resumable
        selectedTurn={null}
        onSelectTurn={() => {}}
        onSend={async () => undefined}
        agents={AGENTS}
      />
    );
    expect(rShell.container.querySelector('#c-reply .reply-why')).toBeNull();
    rShell.unmount();

    // Legacy bare-harness session (no agent_id anywhere).
    const rLegacy = await render(
      <ConvoColumn
        session={session({ agent: 'claude', agent_id: undefined }, [turn({ agent: 'claude', agentId: undefined })])}
        resumable
        selectedTurn={null}
        onSelectTurn={() => {}}
        onSend={async () => undefined}
        agents={AGENTS}
      />
    );
    expect(rLegacy.container.querySelector('#c-reply .reply-why')).toBeNull();
    rLegacy.unmount();

    // New draft session (no agent_id, no turns yet, only defaultAgent).
    const rDraft = await render(
      <ConvoColumn
        session={session({ id: 'draft-1', agent: 'ag_gone', agent_id: undefined }, [])}
        resumable
        defaultAgent="ag_gone"
        selectedTurn={null}
        onSelectTurn={() => {}}
        onSend={async () => undefined}
        agents={AGENTS}
      />
    );
    expect(rDraft.container.querySelector('#c-reply .reply-why')).toBeNull();
  });

  it('keeps cannotContinue in charge when the session is not resumable', async () => {
    const r = await render(
      <ConvoColumn
        session={session()}
        resumable={false}
        selectedTurn={null}
        onSelectTurn={() => {}}
        onSend={async () => undefined}
        agents={AGENTS}
      />
    );
    expect((r.container.querySelector('#input') as HTMLTextAreaElement).disabled).toBe(true);
    expect(r.container.querySelector('#c-reply .reply-why')?.textContent).toBe('This session cannot take another message. Start a new one.');
  });

  it('appears live in App as soon as the session’s agent is removed via settings.changed', async () => {
    let saved: SavedAgent[] = [...AGENTS];
    let pushEvent: ((e: CockpitEvent) => void) | undefined;
    const row: SessionSummary & { agent_id: string } = {
      id: 's_abc123',
      title: 'Fix deploy',
      agent: 'claude',
      agent_id: 'ag_builder',
      client: 'cockpit',
      started: '2026-12-28T10:00:00Z',
      last: '2026-12-28T10:05:00Z',
      open: false,
      resumable: true,
      turns: 1,
      usage: createEmptyUsage(),
    };
    const replay = new ReplayDataSource(jsonl([]));
    const source: DataSource = {
      getSessions: async () => [row],
      getTurns: async () => ({ turns: [turn({ agentId: 'ag_builder' })] }),
      getTurn: (s, t) => replay.getTurn(s, t),
      listAgents: async () => saved,
      sendMessage: async () => ({ session: 's_abc123', turn: 't_2', state: 'submitted' }),
      subscribe: (onEvent, onSnapshot) => {
        pushEvent = onEvent;
        onSnapshot?.([row]);
        return () => {};
      },
    };

    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();

    // Agent is still saved: no notice yet.
    expect(r.container.querySelector('#c-reply .reply-why')).toBeNull();

    // Remove the agent and announce settings.changed for agents.
    saved = [AGENTS[1]];
    await act(async () => {
      pushEvent?.({
        id: 'ev_1',
        kind: 'settings.changed',
        time: '2026-12-28T10:06:00Z',
        session: '',
        setting: 'agents',
        keys: ['ag_builder'],
      });
    });
    await flush();
    await flush();

    expect(r.container.querySelector('#c-reply .reply-why')?.textContent).toBe(EXPECTED);
    expect((r.container.querySelector('#input') as HTMLTextAreaElement).disabled).toBe(false);
  });
});
