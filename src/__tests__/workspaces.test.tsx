// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLOSE_WAITING, hasUnapplied, UNAPPLIED, useWorkspaces, WorkspacesApi } from '../components/Workspaces';
import { LiveDataSource } from '../data/LiveDataSource';
import { CloseState, RunnerInfo, WorkspaceRow } from '../types';
import { OUTCOME_POLL_MS, type WorkspaceOutcome } from '../data/outcome';
import { click, flush, render, unmountAll, MachinesView } from './helpers';

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();

const runners: RunnerInfo[] = [
  { id: 'run_a', name: 'mac', role: 'runner', machine: 'con_aaaaaaaaaaaaaaaa', online: true, last_seen: ago(0), labels: [], harnesses: [] },
  { id: 'run_b', name: 'box', role: 'runner', machine: 'con_bbbbbbbbbbbbbbbb', online: false, last_seen: ago(5), labels: [], harnesses: [] },
];

const ws = (w: Partial<WorkspaceRow> & { workspace: string }): WorkspaceRow => ({ sandbox: true, created: ago(10), ...w });

const rows: WorkspaceRow[] = [
  ws({ workspace: 'ws_old', machine: 'con_aaaaaaaaaaaaaaaa', folder: '/Users/p/Sites/old-app', created: ago(3 * 24 * 60) }),
  ws({ workspace: 'ws_new', machine: 'con_aaaaaaaaaaaaaaaa', folder: '/Users/p/Sites/new-app', created: ago(5), head_turn: 't_2', applied_turn: 't_1' }),
  ws({
    workspace: 'ws_two',
    machine: 'con_bbbbbbbbbbbbbbbb',
    folders: [
      { name: 'api', folder: '/srv/api' },
      { name: 'web', folder: '/srv/web' },
    ],
    created: ago(90),
    head_turn: 't_9',
    applied_turn: 't_9',
  }),
  ws({ workspace: 'ws_closed', machine: 'con_aaaaaaaaaaaaaaaa', folder: '/Users/p/gone', closed: ago(1) }),
  ws({ workspace: 'ws_real', machine: 'con_aaaaaaaaaaaaaaaa', folder: '/Users/p/real', sandbox: false }),
  ws({ workspace: 'ws_local', folder: '/home/p/here', created: ago(30) }),
];

// Close answers 202 queued with the event it names; the outcome route says how
// that close ended. ends sets each workspace's outcome.
const ends = new Map<string, WorkspaceOutcome>();
const api = (
  close: WorkspacesApi['close'] = async (id) => ({ state: 'queued', event: `ev_${id}` })
): WorkspacesApi & { list: ReturnType<typeof vi.fn>; outcome: ReturnType<typeof vi.fn> } => ({
  list: vi.fn(async () => rows),
  close,
  outcome: vi.fn(async (id: string, event: string): Promise<WorkspaceOutcome> => (event === `ev_${id}` ? ends.get(id) : undefined) ?? { state: 'queued' }),
});

const page = async (a: WorkspacesApi) => {
  const r = await render(<MachinesView runners={runners} error={null} onBack={() => {}} workspaces={a} />);
  await flush();
  return r;
};

// The shown runner's Workspaces table, and the ids of its rows in order.
const table = (c: HTMLElement) => c.querySelector('table.rn-workspaces');
const ids = (c: HTMLElement) => [...(table(c)?.querySelectorAll('tr[data-workspace]') ?? [])].map((x) => x.getAttribute('data-workspace'));
const row = (c: HTMLElement, id: string) => c.querySelector(`tr[data-workspace="${id}"]`)!;
const pick = (c: HTMLElement, runner: string) => click(c.querySelector(`[data-runner="${runner}"]`));

afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
});

describe('workspaces on a runner’s page', () => {
  it('shows the picked runner’s open sandbox workspaces on its page, newest first', async () => {
    const r = await page(api());
    // The list on the left is runners only.
    expect(r.container.querySelector('.runners [data-workspace]')).toBeNull();
    // Closed ones, and those in the real folder (nothing to close), are left
    // out. The one with no machine id is the service's own machine's: the
    // first runner listed.
    expect(ids(r.container)).toEqual(['ws_new', 'ws_local', 'ws_old']);
    // Below Harnesses' place, under its own heading.
    expect(table(r.container)!.previousElementSibling!.textContent).toBe('Workspaces');
    // The folder name in full, its path on hover, and when it was made.
    expect(row(r.container, 'ws_old').querySelector('.ws-sub')!.textContent).toBe('old-app · ws_old');
    expect(row(r.container, 'ws_old').querySelector('.ws-sub')!.getAttribute('title')).toBe('/Users/p/Sites/old-app');
    expect(row(r.container, 'ws_old').querySelector('.ws-age')!.textContent).toBe('3 days ago');
    // Another runner's page shows its own.
    await pick(r.container, 'run_b');
    expect(ids(r.container)).toEqual(['ws_two']);
    expect(row(r.container, 'ws_two').querySelector('.ws-sub')!.textContent).toBe('api, web · ws_two');
    expect(row(r.container, 'ws_two').querySelector('.ws-sub')!.getAttribute('title')).toBe('/srv/api\n/srv/web');
    expect(row(r.container, 'ws_two').querySelector('.ws-age')!.textContent).toBe('1 hour ago');
  });

  it('names each workspace’s task (its session’s title), its id and its state (open or closing); closed and put-away ones never show, and there is no toggle for them', async () => {
    const more: WorkspaceRow[] = [
      ...rows,
      ws({ workspace: 'ws_away', machine: 'con_aaaaaaaaaaaaaaaa', folder: '/Users/p/away', closed: ago(30),
        last_action: { kind: 'workspace.closed', put_away: { on: 'on_1' } } as unknown as WorkspaceRow['last_action'] }),
    ];
    const close = vi.fn(async (id: string): Promise<CloseState> => ({ state: 'queued', event: `ev_${id}` }));
    const a: WorkspacesApi = { list: vi.fn(async () => more), close };
    const taskOf = (w: string) => ({ ws_new: 'Fix the login page', ws_old: 'Write the release notes' })[w];
    const r = await render(<MachinesView runners={runners} error={null} onBack={() => {}} workspaces={a} taskOf={taskOf} />);
    await flush();
    const cell = (id: string, sel: string) => row(r.container, id).querySelector(sel)!.textContent;
    expect(cell('ws_new', '.ws-task')).toBe('Fix the login page');
    expect(cell('ws_local', '.ws-task')).toBe('No session yet');
    expect(cell('ws_new', '.ws-id')).toBe('ws_new');
    expect(cell('ws_new', '.ws-state')).toBe('open');
    // Closed and put-away copies are never listed, and nothing offers to show them.
    expect(ids(r.container)).toEqual(['ws_new', 'ws_local', 'ws_old']);
    expect(r.container.querySelector('[data-workspace="ws_closed"], [data-workspace="ws_away"]')).toBeNull();
    expect([...r.container.querySelectorAll('button')].some((b) => /closed/i.test(b.textContent ?? ''))).toBe(false);
    // Close: closing until it runs.
    await click(row(r.container, 'ws_old').querySelector('.ws-close'));
    await flush();
    expect(cell('ws_old', '.ws-state')).toBe('closing');
  });

  it('gives a runner with no open workspaces no table', async () => {
    const a: WorkspacesApi = { list: async () => rows.filter((w) => w.machine === 'con_bbbbbbbbbbbbbbbb'), close: async () => ({}) };
    const r = await page(a);
    expect(table(r.container)).toBeNull();
  });

  it('marks a workspace with changes not applied, with a tooltip that says so', async () => {
    const r = await page(api());
    const mark = (id: string) => row(r.container, id).querySelector('.ws-unapplied');
    expect(mark('ws_new')!.getAttribute('title')).toBe(UNAPPLIED);
    expect(mark('ws_new')!.querySelector('svg')).not.toBeNull();
    expect(mark('ws_old')).toBeNull();
    // Everything applied up to its latest turn: no mark.
    await pick(r.container, 'run_b');
    expect(mark('ws_two')).toBeNull();
    expect(hasUnapplied(ws({ workspace: 'x' }))).toBe(false);
  });

  // A list that answers the rows given, then the next list once set.
  const listing = (close: WorkspacesApi['close']) => {
    let now = rows;
    const a = { list: vi.fn(async () => now), close };
    return { a, set: (next: WorkspaceRow[]) => (now = next) };
  };
  const closedNow = (id: string) => rows.map((w) => (w.workspace === id ? { ...w, closed: ago(0) } : w));
  const label = (c: HTMLElement, id: string) => row(c, id).querySelector('.ws-close')!.textContent;

  it('closes a workspace with no confirm (202), and the row goes when its outcome says closed', async () => {
    const close = vi.fn(async (id: string): Promise<CloseState> => ({ state: 'queued', event: `ev_${id}` }));
    const { a } = listing(close);
    const outcome = vi.fn(async (_id: string, _event: string): Promise<WorkspaceOutcome> => ({ state: 'closed', kind: 'workspace.closed' }));
    const r = await page({ ...a, outcome });
    const btn = row(r.container, 'ws_old').querySelector('.ws-close')!;
    // Quiet: a text action, not a bordered button.
    expect(btn.className).toContain('link-btn');
    await click(btn);
    await flush();
    expect(close).toHaveBeenCalledWith('ws_old');
    expect(r.container.querySelector('[role="dialog"]')).toBeNull();
    // It follows the event its own 202 named, and the outcome alone takes the
    // row away: the list still lists it open.
    expect(outcome).toHaveBeenCalledWith('ws_old', 'ev_ws_old');
    expect(ids(r.container)).toEqual(['ws_new', 'ws_local']);
  });

  it('keeps a row whose close still waits, marked Closing…, until the service lists it closed', async () => {
    const close = vi.fn(async (): Promise<CloseState> => ({ state: 'queued' }));
    const { a, set } = listing(close);
    vi.useFakeTimers({ toFake: ['setInterval'] });
    try {
      const r = await page(a);
      await click(row(r.container, 'ws_new').querySelector('.ws-close'));
      await flush();
      // The service still lists it open: the close waits behind a turn.
      expect(ids(r.container)).toEqual(['ws_new', 'ws_local', 'ws_old']);
      expect(label(r.container, 'ws_new')).toBe('Closing…');
      expect(row(r.container, 'ws_new').querySelector('.ws-close')!.getAttribute('title')).toBe(CLOSE_WAITING);
      expect(label(r.container, 'ws_old')).toBe('Close');
      vi.advanceTimersByTime(30_000);
      await flush();
      expect(ids(r.container)).toEqual(['ws_new', 'ws_local', 'ws_old']);
      expect(label(r.container, 'ws_new')).toBe('Closing…');
      // The close ran: the next read lists it closed and the row goes.
      set(closedNow('ws_new'));
      vi.advanceTimersByTime(30_000);
      await flush();
      expect(ids(r.container)).toEqual(['ws_local', 'ws_old']);
      // A later turn copies it again: the service lists it open, and so does the page.
      set(rows);
      vi.advanceTimersByTime(30_000);
      await flush();
      expect(ids(r.container)).toEqual(['ws_new', 'ws_local', 'ws_old']);
      expect(label(r.container, 'ws_new')).toBe('Close');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a failed close (workspace.failed on its outcome) in plain words on its row, and keeps the row', async () => {
    ends.set('ws_old', { state: 'failed', kind: 'workspace.failed', error: 'the copy could not be removed: permission denied' });
    const r = await page(api());
    await click(row(r.container, 'ws_old').querySelector('.ws-close'));
    await flush();
    expect(ids(r.container)).toEqual(['ws_new', 'ws_local', 'ws_old']);
    expect(label(r.container, 'ws_old')).toBe('Close');
    const err = r.container.querySelector('.ws-err-row')!;
    expect(err.previousElementSibling!.getAttribute('data-workspace')).toBe('ws_old');
    expect(err.textContent).toBe('The close did not run: the copy could not be removed: permission denied.');
    ends.clear();
  });

  it('asked again while its close still waits, shows the service’s words and stays Closing…', async () => {
    const close = vi
      .fn<(id: string) => Promise<CloseState>>()
      .mockResolvedValueOnce({ state: 'running' })
      .mockRejectedValueOnce(new Error('an apply, discard, update or close of this workspace is still running or waiting'));
    const r = await page(api(close));
    await click(row(r.container, 'ws_old').querySelector('.ws-close'));
    await flush();
    expect(label(r.container, 'ws_old')).toBe('Closing…');
    await click(row(r.container, 'ws_old').querySelector('.ws-close'));
    await flush();
    expect(close).toHaveBeenCalledTimes(2);
    expect(label(r.container, 'ws_old')).toBe('Closing…');
    expect(r.container.querySelector('.ws-err')!.textContent).toBe(
      'an apply, discard, update or close of this workspace is still running or waiting'
    );
  });

  it('keeps the row and shows the API’s words when Close is refused', async () => {
    const r = await page(api(async () => Promise.reject(new Error('an apply of this workspace is still running'))));
    await click(row(r.container, 'ws_old').querySelector('.ws-close'));
    await flush();
    expect(ids(r.container)).toEqual(['ws_new', 'ws_local', 'ws_old']);
    expect(r.container.querySelector('.ws-err')!.textContent).toBe('an apply of this workspace is still running');
  });

  it('shows no workspaces for a source without them', async () => {
    const r = await render(<MachinesView runners={runners} error={null} onBack={() => {}} />);
    expect(table(r.container)).toBeNull();
  });

  it('stops polling a close outcome when leaving the page', async () => {
    vi.useFakeTimers();
    try {
      const a = api();
      const r = await page(a);
      await click(row(r.container, 'ws_old').querySelector('.ws-close'));
      await flush();
      expect(a.outcome).toHaveBeenCalledTimes(1);

      r.unmount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(OUTCOME_POLL_MS * 3);
      });
      await flush();
      expect(a.outcome).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reconciles a failed close after switching machines and preserves its reason', async () => {
    vi.useFakeTimers();
    try {
      let result: WorkspaceOutcome = { state: 'queued' };
      const outcome = vi.fn(async (_id: string, _event: string): Promise<WorkspaceOutcome> => result);
      const a: WorkspacesApi = {
        list: vi.fn(async () => rows),
        close: vi.fn(async (id: string): Promise<CloseState> => ({ state: 'queued', event: `ev_${id}` })),
        outcome,
      };
      const r = await page(a);
      await click(row(r.container, 'ws_old').querySelector('.ws-close'));
      await flush();
      expect(label(r.container, 'ws_old')).toBe('Closing…');

      // Switch to another machine while the close waits; the table unmounts,
      // but useWorkspaces keeps following the outcome.
      await pick(r.container, 'run_b');
      await flush();

      result = { state: 'failed', kind: 'workspace.failed', error: 'permission denied' };
      await act(async () => {
        await vi.advanceTimersByTimeAsync(OUTCOME_POLL_MS);
      });
      await flush();

      // Returning to the first machine shows Close again (asked cleared) with
      // the failure reason intact, and polling has stopped.
      await pick(r.container, 'run_a');
      await flush();
      expect(row(r.container, 'ws_old').querySelector('.ws-state')!.textContent).toBe('open');
      expect(label(r.container, 'ws_old')).toBe('Close');
      expect(r.container.querySelector('.ws-err')!.textContent).toBe('The close did not run: permission denied.');

      const callsAfterFail = outcome.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(OUTCOME_POLL_MS * 3);
      });
      await flush();
      expect(outcome).toHaveBeenCalledTimes(callsAfterFail);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not start polling a close outcome if the page unmounts before Close answers', async () => {
    vi.useFakeTimers();
    try {
      let resolveClose!: (v: CloseState) => void;
      const close = vi.fn(() => new Promise<CloseState>((res) => (resolveClose = res)));
      const a = api(close);
      const r = await page(a);
      await click(row(r.container, 'ws_old').querySelector('.ws-close'));
      r.unmount();

      resolveClose({ state: 'queued', event: 'ev_ws_old' });
      await flush();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(OUTCOME_POLL_MS * 2);
      });
      await flush();
      expect(a.outcome).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops polling an earlier close outcome when a newer Close returns another event', async () => {
    vi.useFakeTimers();
    try {
      const close = vi
        .fn<(id: string) => Promise<CloseState>>()
        .mockResolvedValueOnce({ state: 'queued', event: 'ev_first' })
        .mockResolvedValueOnce({ state: 'queued', event: 'ev_second' });
      const outcome = vi.fn(async (_id: string, _event: string): Promise<WorkspaceOutcome> => ({ state: 'queued' }));
      const a: WorkspacesApi = { list: vi.fn(async () => rows), close, outcome };
      const r = await page(a);

      await click(row(r.container, 'ws_old').querySelector('.ws-close'));
      await flush();
      expect(outcome).toHaveBeenCalledWith('ws_old', 'ev_first');

      await click(row(r.container, 'ws_old').querySelector('.ws-close'));
      await flush();
      expect(outcome).toHaveBeenCalledWith('ws_old', 'ev_second');

      outcome.mockClear();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(OUTCOME_POLL_MS * 2);
      });
      await flush();
      expect(outcome.mock.calls.length).toBeGreaterThan(0);
      expect(outcome.mock.calls.every(([, ev]) => ev === 'ev_second')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes generation at ask time so a late older Close answer cannot supersede a newer Close', async () => {
    vi.useFakeTimers();
    try {
      let resolveOlder!: (v: CloseState) => void;
      let resolveNewer!: (v: CloseState) => void;
      const close = vi
        .fn<(id: string) => Promise<CloseState>>()
        .mockImplementationOnce(() => new Promise<CloseState>((res) => (resolveOlder = res)))
        .mockImplementationOnce(() => new Promise<CloseState>((res) => (resolveNewer = res)));
      const outcome = vi.fn(async (_id: string, _event: string): Promise<WorkspaceOutcome> => ({ state: 'queued' }));
      const a: WorkspacesApi = { list: vi.fn(async () => rows), close, outcome };

      let hook!: ReturnType<typeof useWorkspaces>;
      const Harness = () => {
        hook = useWorkspaces(a);
        return null;
      };
      await render(<Harness />);
      await flush();

      // Ask an older Close, then ask a newer Close before the older one answers.
      await act(async () => {
        hook.close('ws_old');
        hook.close('ws_old');
      });

      // The newer Close answers first and starts following ev_newer.
      await act(async () => {
        resolveNewer({ state: 'queued', event: 'ev_newer' });
      });
      await flush();
      expect(outcome).toHaveBeenCalledWith('ws_old', 'ev_newer');

      // The older Close answers late: it must not supersede ev_newer or start polling ev_older.
      await act(async () => {
        resolveOlder({ state: 'queued', event: 'ev_older' });
      });
      await flush();

      outcome.mockClear();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(OUTCOME_POLL_MS * 2);
      });
      await flush();
      expect(outcome.mock.calls.length).toBeGreaterThan(0);
      expect(outcome.mock.calls.every(([, ev]) => ev === 'ev_newer')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('tracks in-flight Close buttons per workspace so settling one keeps another disabled', async () => {
    let resolveFirst!: (v: CloseState) => void;
    let resolveSecond!: (v: CloseState) => void;
    const close = vi
      .fn<(id: string) => Promise<CloseState>>()
      .mockImplementationOnce(() => new Promise<CloseState>((res) => (resolveFirst = res)))
      .mockImplementationOnce(() => new Promise<CloseState>((res) => (resolveSecond = res)));
    const a: WorkspacesApi = { list: vi.fn(async () => rows), close };
    const r = await page(a);

    const btnOld = () => row(r.container, 'ws_old').querySelector('.ws-close') as HTMLButtonElement;
    const btnNew = () => row(r.container, 'ws_new').querySelector('.ws-close') as HTMLButtonElement;

    await click(btnOld());
    await click(btnNew());
    expect(btnOld().disabled).toBe(true);
    expect(btnNew().disabled).toBe(true);

    resolveFirst({ state: 'queued' });
    await flush();
    expect(btnOld().disabled).toBe(false);
    expect(btnNew().disabled).toBe(true);

    resolveSecond({ state: 'queued' });
    await flush();
    expect(btnNew().disabled).toBe(false);
  });
});

describe('the live source’s workspaces', () => {
  const src = () => new LiveDataSource({ baseUrl: 'http://svc', token: 'tok' });

  it('lists them from GET /api/v0/workspaces, and null without the route', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ workspaces: rows }), { status: 200 }));
    expect(await src().listWorkspaces()).toHaveLength(rows.length);
    expect(String(f.mock.calls[0][0])).toBe('http://svc/api/v0/workspaces');
    f.mockResolvedValueOnce(new Response('not found', { status: 404 }));
    expect(await src().listWorkspaces()).toBeNull();
  });

  it('closes with POST /api/v0/workspaces/{id}/close (202) and rejects a refusal in the API’s words', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ state: 'queued', event: 'ev_c' }), { status: 202 }));
    expect(await src().closeWorkspace('ws_1')).toEqual({ state: 'queued', event: 'ev_c' });
    expect(String(f.mock.calls[0][0])).toBe('http://svc/api/v0/workspaces/ws_1/close');
    expect((f.mock.calls[0][1] as RequestInit).method).toBe('POST');
    f.mockResolvedValueOnce(new Response(JSON.stringify({ state: 'failed', error: 'still running or waiting' }), { status: 409 }));
    await expect(src().closeWorkspace('ws_1')).rejects.toThrow('still running or waiting');
    // The outcome of that close, by its event.
    f.mockResolvedValueOnce(new Response(JSON.stringify({ kind: 'workspace.closed', workspace: 'ws_1' }), { status: 200 }));
    expect((await src().getWorkspaceOutcome('ws_1', 'ev_c')).state).toBe('closed');
    expect(String(f.mock.calls[2][0])).toBe('http://svc/api/v0/workspaces/ws_1/outcome?event=ev_c');
  });
});
