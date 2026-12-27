// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ApplyPanel, TURN_FINISHING } from '../components/Changes';
import { ConvoColumn } from '../components/ConvoColumn';
import { OpenKey } from '../components/Notice';
import { LiveDataSource } from '../data/LiveDataSource';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { STREAM_HIDDEN_MS } from '../data/useTabShown';
import { ApplyPreview, CockpitEvent, DataSource, SavedAgent } from '../types';
import { click, ev, flushTurns, jsonl, openSession, render, unmountAll } from './helpers';

const notReady = () => Object.assign(new Error('the turn is not ready; ask again once it ends (turn.ended)'), { status: 409 });
const timeout = "the folder's machine did not answer in time, so no preview was made; nothing was written: ask again";
const preview: ApplyPreview = {
  session: 'c1', isolated: true, unapplied: true, turn: 'T1', turns: ['T1'], count: 1,
  files: [{ path: 'a.txt', change: 'added', added: 1, removed: 0 }], conflicts: [],
};
const working = [
  ev({ session: 'c1', kind: 'session.registered', agent: 'claude', folder: '/w' }),
  ev({ session: 'c1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'edit a.txt' }),
  ev({ session: 'c1', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
];

// A stream that really stops delivering when unsubscribed. The recording
// still advances, so a new snapshot can show a turn whose end was missed.
function service(extra: Partial<DataSource> = {}) {
  let events = [...working];
  let replay = new ReplayDataSource(jsonl(events));
  let listener: ((e: CockpitEvent) => void) | undefined;
  let snapshot: Parameters<NonNullable<DataSource['subscribe']>>[1];
  const getSessions = async () => (await replay.getSessions()).map((s) => ({ ...s, workspace: `ws_${s.id}`, sandbox: true }));
  const source: DataSource = {
    getSessions,
    getTurns: (id) => replay.getTurns(id),
    getTurn: (s, t) => replay.getTurn(s, t),
    readRunners: async () => ({ runners: [], pending: [] }),
    listApps: async () => [],
    getApp: vi.fn(),
    addApp: vi.fn(),
    subscribe: vi.fn((cb, snap) => {
      listener = cb;
      snapshot = snap;
      void getSessions().then((list) => snap?.(list));
      return () => { listener = undefined; };
    }),
    ...extra,
  };
  return {
    source,
    push(e: CockpitEvent, deliver = true) {
      events.push(e);
      replay = new ReplayDataSource(jsonl(events));
      if (deliver) listener?.(e);
    },
    async snapshot() { snapshot?.(await getSessions()); },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});
afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
});

async function visibility(state: DocumentVisibilityState) {
  await act(async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
  });
}
async function navigate(path: string) {
  await act(async () => {
    window.history.pushState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
}
const bar = (c: HTMLElement) => c.querySelector('#c-reply .apply-bar');
const button = (c: ParentNode, text: string) => [...c.querySelectorAll('button')].find((b) => b.textContent === text);

describe('Changes after a stream gap (#127)', () => {
  for (const gap of ['hidden tab', 'Machines', 'Apps', 'new snapshot', 'dropped session events', 'dropped all events']) {
    it(`reads the preview after ${gap}`, async () => {
      let ended = false;
      const getWorkspaceChanges = vi.fn(async () => { if (!ended) throw notReady(); return preview; });
      const live = service({ getWorkspaceChanges });
      const r = await render(<App dataSource={live.source} />);
      await flushTurns();
      expect(getWorkspaceChanges).toHaveBeenCalledTimes(1);
      expect(bar(r.container)).toBeNull();
      expect(r.container.querySelector('#c-reply .form-error')).toBeNull();
      if (gap === 'hidden tab') {
        await visibility('hidden');
        await act(async () => { await vi.advanceTimersByTimeAsync(STREAM_HIDDEN_MS + 1); });
      } else if (gap === 'Machines' || gap === 'Apps') await navigate(`/${gap.toLowerCase()}`);
      ended = true;
      live.push(ev({ session: 'c1', kind: 'turn.completed', turn: 'T1', outcome: 'finished' }), false);
      if (gap === 'hidden tab') await visibility('visible');
      else if (gap === 'Machines' || gap === 'Apps') await navigate('/');
      else if (gap === 'new snapshot') await act(() => live.snapshot());
      else await act(async () => live.push(ev({
        session: '', kind: 'events.dropped', sessions: ['c1'], all_sessions: gap === 'dropped all events',
      })));
      await flushTurns();
      expect(bar(r.container)?.textContent).toContain('1 file changed, not applied');
      expect(getWorkspaceChanges).toHaveBeenCalledTimes(2);
    });
  }

  it('does not read this preview for a gap in another session', async () => {
    const getWorkspaceChanges = vi.fn(async () => preview);
    const live = service({ getWorkspaceChanges });
    await render(<App dataSource={live.source} />);
    await flushTurns();
    await act(async () => live.push(ev({ session: '', kind: 'events.dropped', sessions: ['elsewhere'] })));
    await flushTurns();
    expect(getWorkspaceChanges).toHaveBeenCalledTimes(1);
  });

  it('follows a gap with one new read when the old read is still in flight', async () => {
    let reject: (e: Error) => void = () => {};
    const getWorkspaceChanges = vi.fn<NonNullable<DataSource['getWorkspaceChanges']>>()
      .mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }))
      .mockResolvedValue(preview);
    const live = service({ getWorkspaceChanges });
    const r = await render(<App dataSource={live.source} />);
    await flushTurns();
    await act(() => live.snapshot());
    expect(getWorkspaceChanges).toHaveBeenCalledTimes(1);
    await act(async () => reject(notReady()));
    await flushTurns();
    expect(getWorkspaceChanges).toHaveBeenCalledTimes(2);
    expect(bar(r.container)?.textContent).toContain('1 file changed, not applied');
  });

  it('frees Apply when the turn ended in a gap', async () => {
    const applyWorkspace = vi.fn(async () => { throw notReady(); });
    const live = service({ getWorkspaceChanges: async () => preview, applyWorkspace });
    const r = await render(<App dataSource={live.source} />);
    await flushTurns();
    await click(r.container.querySelector('.ab-review'));
    await flushTurns();
    await click(button(r.container, 'Apply'));
    expect(r.container.textContent).toContain(TURN_FINISHING);
    await act(() => live.snapshot());
    await flushTurns();
    expect(r.container.textContent).not.toContain(TURN_FINISHING);
    expect(button(r.container, 'Apply')?.disabled).toBe(false);
  });

  for (const gap of ['hidden tab', 'new snapshot', 'dropped events']) {
    for (const editing of [true, false]) {
      it(`preserves the ${editing ? 'edited' : 'new'} agent form after ${gap}, warning only for edits`, async () => {
        window.history.replaceState(null, '', '/agents');
        let agent: SavedAgent = { id: 'a1', name: 'Before', harness: 'claude', access: 'subscription' };
        const listAgents = vi.fn(async () => [agent]);
        const updateAgent = vi.fn();
        const live = service({
          listAgents, updateAgent, createAgent: vi.fn(),
          getHarnesses: async () => [{ name: 'claude', label: 'Claude Code', found: true, access: [{ kind: 'subscription', label: 'Plan', models: [] }] }],
        });
        const r = await render(<App dataSource={live.source} />);
        await flushTurns();
        await click(r.container.querySelector(editing ? '[data-agent="a1"] .act-edit' : '.add-agent'));
        await flushTurns();
        const name = () => r.container.querySelector<HTMLInputElement>('.agent-form input[name="name"]')!;
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name(), 'Unsaved name');
          name().dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(r.container.querySelector('.ad-stale')).toBeNull();
        const reads = listAgents.mock.calls.length;
        agent = { ...agent, name: 'Changed elsewhere' };
        if (gap === 'hidden tab') {
          await visibility('hidden');
          await act(async () => { await vi.advanceTimersByTimeAsync(STREAM_HIDDEN_MS + 1); });
          await visibility('visible');
        } else if (gap === 'new snapshot') await act(() => live.snapshot());
        else await act(async () => live.push(ev({ session: '', kind: 'events.dropped', sessions: ['elsewhere'] })));
        await flushTurns();
        expect(name().value).toBe('Unsaved name');
        expect(listAgents).toHaveBeenCalledTimes(reads);
        expect(updateAgent).not.toHaveBeenCalled();
        if (editing) expect(r.container.querySelector('.ad-stale')?.textContent).toContain('Changed elsewhere since you opened it.');
        else expect(r.container.querySelector('.ad-stale')).toBeNull();
      });
    }
  }

  it('reads renamed agents again after a hidden tab returns', async () => {
    let agents: SavedAgent[] = [{ id: 'a1', name: 'Before', harness: 'claude', access: 'subscription' }];
    const listAgents = vi.fn(async () => agents);
    const live = service({ listAgents });
    const r = await render(<App dataSource={live.source} />);
    await flushTurns();
    expect(r.container.querySelector('#agents')?.textContent).toContain('Before');
    await visibility('hidden');
    await act(async () => { await vi.advanceTimersByTimeAsync(STREAM_HIDDEN_MS + 1); });
    agents = [{ ...agents[0], name: 'After' }];
    await visibility('visible');
    await flushTurns();
    expect(r.container.querySelector('#agents')?.textContent).toContain('After');
    expect(listAgents).toHaveBeenCalledTimes(2);
  });
});

describe('A failed Changes read (#127)', () => {
  for (const canOpenKey of [true, false]) {
    it(`preserves Changes error text and retry${canOpenKey ? ', linking its key' : ' without a key page'}`, async () => {
      const key = 'key_00000000000000aa';
      const message = `The key ${key} forbids reading changes.`;
      const openKey = vi.fn();
      const retry = vi.fn();
      const session = (await openSession(new ReplayDataSource(jsonl(working)), 'c1'))!;
      const r = await render(
        <OpenKey.Provider value={canOpenKey ? openKey : undefined}>
          <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}}
            changesError={{ message, reading: false, retry }} />
        </OpenKey.Provider>
      );
      const notice = r.container.querySelector('.changes-error')!;
      expect(notice.textContent).toBe(`Changes: ${message} Try again`);
      const link = notice.querySelector('a');
      if (canOpenKey) {
        expect(link?.getAttribute('href')).toBe(`/keys#${key}`);
        await act(async () => { link!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })); });
        expect(openKey).toHaveBeenCalledWith(key);
      } else expect(link).toBeNull();
      await click(button(notice, 'Try again'));
      expect(retry).toHaveBeenCalledTimes(1);
    });
  }

  for (const status of [503, 504]) {
    it(`preserves the API's words and status on a ${status} read`, async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: timeout }), { status })));
      const source = new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 'test' });
      await expect(source.getWorkspaceChanges('ws_c1')).rejects.toMatchObject({ message: timeout, status });
    });
  }

  it('shows the failure without an earlier preview and retries once, fresh, without a reload', async () => {
    let resolve: (p: ApplyPreview) => void = () => {};
    const getWorkspaceChanges = vi.fn<NonNullable<DataSource['getWorkspaceChanges']>>()
      .mockRejectedValueOnce(new Error(timeout))
      .mockImplementation(() => new Promise((r) => { resolve = r; }));
    const live = service({ getWorkspaceChanges });
    const r = await render(<App dataSource={live.source} />);
    await flushTurns();
    expect(r.container.querySelector('#c-reply')?.textContent).toContain(timeout);
    await click(button(r.container, 'Try again'));
    expect(getWorkspaceChanges).toHaveBeenLastCalledWith('ws_c1', true);
    expect(button(r.container, 'Reading…')?.disabled).toBe(true);
    await click(button(r.container, 'Reading…'));
    expect(getWorkspaceChanges).toHaveBeenCalledTimes(2);
    await act(async () => resolve(preview));
    await flushTurns();
    expect(r.container.textContent).not.toContain(timeout);
    expect(bar(r.container)?.textContent).toContain('1 file changed, not applied');
  });

  it('keeps the known files alongside an error and clears both after a successful empty preview', async () => {
    const getWorkspaceChanges = vi.fn<NonNullable<DataSource['getWorkspaceChanges']>>()
      .mockResolvedValueOnce(preview)
      .mockRejectedValueOnce(new Error(timeout))
      .mockResolvedValue({ ...preview, unapplied: false, count: 0, files: [] });
    const live = service({ getWorkspaceChanges });
    const r = await render(<App dataSource={live.source} />);
    await flushTurns();
    await act(async () => live.push(ev({ session: 'c1', kind: 'turn.changed', turn: 'T1' })));
    await flushTurns();
    expect(bar(r.container)?.textContent).toContain('1 file changed, not applied');
    expect(r.container.querySelector('#c-reply')?.textContent).toContain(timeout);
    await click(button(r.container, 'Try again'));
    await flushTurns();
    expect(r.container.textContent).not.toContain(timeout);
    expect(bar(r.container)).toBeNull();
  });

  it('offers a retry in the Changes panel even when no preview has arrived', async () => {
    const onRefresh = vi.fn();
    const r = await render(<ApplyPanel preview={null} error={timeout} onRefresh={onRefresh} />);
    expect(r.container.textContent).toContain(timeout);
    await click(button(r.container, 'Try again'));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(r.container.textContent).not.toContain('Nothing to apply');
  });

  for (const retryFrom of ['conversation', 'panel']) {
    it(`retries from the ${retryFrom} while the displayed session differs from the failed selection`, async () => {
      let resolve: (p: ApplyPreview) => void = () => {};
      const getWorkspaceChanges = vi.fn<NonNullable<DataSource['getWorkspaceChanges']>>()
        .mockResolvedValueOnce(preview)
        .mockRejectedValueOnce(new Error(timeout))
        .mockImplementationOnce(() => new Promise((done) => { resolve = done; }))
        .mockRejectedValueOnce(new Error('read failed again'))
        .mockResolvedValue({ ...preview, count: 2 });
      const live = service({ getWorkspaceChanges });
      const getTurns = live.source.getTurns;
      live.source.getTurns = (id) => id === 'c2'
        ? Promise.reject(new Error('session unavailable'))
        : getTurns(id);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const r = await render(<App dataSource={live.source} />);
      await flushTurns();
      await click(r.container.querySelector('.ab-review')); // Opening reads a fresh preview.
      await flushTurns();
      await click(button(r.container.querySelector('#c-reply')!, 'Try again'));
      expect(getWorkspaceChanges).toHaveBeenCalledTimes(3);
      await act(async () => live.push(ev({ session: 'c2', kind: 'session.registered', agent: 'claude', folder: '/other' })));
      await flushTurns();
      await click(r.container.querySelector('#sessions [data-session="c2"]'));
      await flushTurns();
      expect(warn).toHaveBeenCalledWith('Reading session c2 failed:', expect.any(Error));
      // c1 is still displayed. Its pending read may settle, and its visible
      // retry controls must work without selecting c1 again.
      expect(r.container.querySelector('#convo')?.getAttribute('data-session')).toBe('c1');
      await act(async () => resolve({ ...preview, count: 3 }));
      await flushTurns();
      expect(bar(r.container)?.textContent).toContain('3 files changed, not applied');
      expect(r.container.textContent).not.toContain(timeout);
      await act(async () => live.push(ev({ session: 'c1', kind: 'turn.changed', turn: 'T1' })));
      await flushTurns();
      expect(r.container.textContent).toContain('read failed again');
      const retries = [...r.container.querySelectorAll('button')].filter((b) => b.textContent === 'Try again');
      expect(retries).toHaveLength(2);
      expect(retries.every((b) => !b.disabled)).toBe(true);
      const retry = retries.find((b) => !!b.closest('#c-reply') === (retryFrom === 'conversation'));
      await click(retry);
      await flushTurns();
      expect(getWorkspaceChanges).toHaveBeenLastCalledWith('ws_c1', true);
      expect(getWorkspaceChanges).toHaveBeenCalledTimes(5);
      expect(bar(r.container)?.textContent).toContain('2 files changed, not applied');
      expect(r.container.textContent).not.toContain('read failed again');
    });
  }

  it.each(['success', 'failure'])('ignores an old %s and its queued retry after switching sessions', async (outcome) => {
    let settle: () => void = () => {};
    const getWorkspaceChanges = vi.fn<NonNullable<DataSource['getWorkspaceChanges']>>()
      .mockImplementationOnce(() => new Promise((resolve, reject) => {
        settle = () => outcome === 'success' ? resolve(preview) : reject(new Error(timeout));
      }))
      .mockResolvedValue({ ...preview, session: 'c2', count: 2 });
    const live = service({ getWorkspaceChanges });
    const r = await render(<App dataSource={live.source} />);
    await flushTurns();
    await act(() => live.snapshot()); // Queue a read for c1 behind the pending one.
    await act(async () => live.push(ev({ session: 'c2', kind: 'session.registered', agent: 'claude', folder: '/other' })));
    await flushTurns();
    await click(r.container.querySelector('#sessions [data-session="c2"]'));
    await flushTurns();
    expect(bar(r.container)?.textContent).toContain('2 files changed, not applied');
    await act(async () => settle());
    await flushTurns();
    expect(r.container.textContent).not.toContain(timeout);
    expect(bar(r.container)?.textContent).toContain('2 files changed, not applied');
    expect(getWorkspaceChanges).toHaveBeenCalledTimes(2);
  });
});
