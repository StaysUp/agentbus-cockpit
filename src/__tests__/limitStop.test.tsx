// @vitest-environment jsdom
// A turn that failed because its agent's plan ran out: the conversation says
// which limit and when it resets, and Continue opens a new session in the same
// folder on another agent, with its first message filled in and not sent
// (AgentBus refuses a message that names another agent in a session, 409).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { DataSource, PlanReading, SavedAgent, SubscriptionList } from '../types';
import { click, ev, flush, liveReplay, render, unmountAll, until } from './helpers';

const CLAUDE: SavedAgent = { id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' };
const CODEX: SavedAgent = { id: 'codex', name: 'Codex', harness: 'codex', access: 'subscription' };

// A turn on Claude that ended with an error: the agent exited with code 1.
const failedTurn = () => [
  ev({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'fix the login test', agent: 'claude', agent_id: 'claude', folder: '/w' }),
  ev({ session: 's1', kind: 'run.started', turn: 'T1' }),
  ev({ session: 's1', kind: 'run.ended', turn: 'T1', exit_code: 1, error: 'agent exited' }),
];

const inFuture = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();
const reading = (over: Partial<PlanReading> = {}): PlanReading => ({
  window: '5h', window_minutes: 300, used_percent: 100, status: 'rejected', resets_at: inFuture(3), read_at: new Date().toISOString(), ...over,
});
const subs = (claude: PlanReading[]): SubscriptionList => ({
  subscriptions: [
    { harness: 'claude', connected: true, expired: false, usage: claude },
    { harness: 'codex', connected: true, expired: false },
  ],
});

function source(usage: PlanReading[]) {
  const base = liveReplay(failedTurn());
  const resumable = <T extends { resumable?: boolean }>(list: T[]) => list.map((s) => ({ ...s, resumable: true }));
  const createWorkspace = vi.fn(async () => 'ws_new');
  const startInWorkspace = vi.fn(async () => ({ session: 's2', turn: 'T2', state: 'working' as const }));
  const sendMessage = vi.fn(async (id: string) => ({ session: id, turn: 'Tnext', state: 'working' as const }));
  const src: DataSource = {
    ...base.source,
    getSessions: async () => resumable(await base.source.getSessions()),
    subscribe: (cb, snap) => base.source.subscribe!(cb, (list, c) => snap?.(resumable(list), c)),
    listAgents: async () => [CLAUDE, CODEX],
    listSubscriptions: async () => subs(usage),
    createWorkspace,
    startInWorkspace,
    sendMessage,
  };
  return { src, createWorkspace, startInWorkspace, sendMessage };
}

afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
});

describe('a turn stopped by a plan limit', () => {
  it('says which limit and offers another agent, which opens a new session with the message filled in', async () => {
    const { src, createWorkspace, startInWorkspace, sendMessage } = source([reading()]);
    const r = await render(<App dataSource={src} />);
    await until(() => r.container.querySelector('#convo .limit-stop') !== null, 'the limit notice');
    const notice = r.container.querySelector('#convo .limit-stop')!;
    expect(notice.querySelector('.limit-stop-text')!.textContent).toMatch(/^Claude Code has used its 5-hour limit\. It resets /);
    const buttons = [...notice.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toEqual(['Continue on Codex']);

    await click(notice.querySelector('button'));
    await until(() => createWorkspace.mock.calls.length === 1, 'the new session');
    // Same folder, the other agent.
    expect(createWorkspace.mock.calls[0]).toEqual([expect.objectContaining({ agent: 'codex', folder: '/w' })]);
    // The first message is in the box for the person to read; nothing is sent.
    await until(() => (r.container.querySelector('#c-reply textarea') as HTMLTextAreaElement | null)?.value.startsWith('Claude Code started this work') === true, 'the filled message');
    const text = (r.container.querySelector('#c-reply textarea') as HTMLTextAreaElement).value;
    expect(text).toContain('5-hour limit ran out');
    expect(text).toContain('Look at what is in the folder, then carry on.');
    await flush();
    expect(startInWorkspace).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    r.unmount();
  });

  it('shows the words of the service when the new session is refused, and opens nothing', async () => {
    const { src, createWorkspace, startInWorkspace } = source([reading()]);
    createWorkspace.mockRejectedValueOnce(new Error('That folder does not exist.'));
    const r = await render(<App dataSource={src} />);
    await until(() => r.container.querySelector('#convo .limit-stop button') !== null, 'the button');
    await click(r.container.querySelector('#convo .limit-stop button'));
    await until(() => r.container.querySelector('#c-reply .form-error') !== null, 'the refusal');
    expect(r.container.querySelector('#c-reply .form-error')!.textContent).toBe('That folder does not exist.');
    // Still in the stopped session: its notice is there, the box is empty, nothing started.
    expect(r.container.querySelector('#convo .limit-stop')).not.toBeNull();
    expect((r.container.querySelector('#c-reply textarea') as HTMLTextAreaElement).value).toBe('');
    expect(startInWorkspace).not.toHaveBeenCalled();
    r.unmount();
  });

  it('shows no notice while the plan has room', async () => {
    const { src } = source([reading({ used_percent: 40, status: 'allowed' })]);
    const r = await render(<App dataSource={src} />);
    await until(() => r.container.querySelector('#convo .tb') !== null, 'the turn');
    await flush();
    expect(r.container.querySelector('#convo .limit-stop')).toBeNull();
    r.unmount();
  });

  it('shows no notice once the window has reset', async () => {
    const { src } = source([reading({ resets_at: new Date(Date.now() - 60_000).toISOString() })]);
    const r = await render(<App dataSource={src} />);
    await until(() => r.container.querySelector('#convo .tb') !== null, 'the turn');
    await flush();
    expect(r.container.querySelector('#convo .limit-stop')).toBeNull();
    r.unmount();
  });
});
