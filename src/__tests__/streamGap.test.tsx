// @vitest-environment jsdom
// A gap in the event stream: the tab gives its stream back once it has been
// hidden for STREAM_HIDDEN_MS, the Apps and Secrets pages turn it off, and so
// does Machines on a service that does not say when machines change; the
// service drops events it cannot send in time (events.dropped). The gap's
// events never come, so what they would have read again is read once the
// stream starts over. #457: a turn that ended in a gap left no "N files
// changed" bar, and so no Apply, until a reload.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { TURN_FINISHING } from '../components/Changes';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { STREAM_HIDDEN_MS } from '../data/useTabShown';
import { Policy, SettingsInfo } from '../data/settings';
import { ApplyPreview, ApplyState, CockpitEvent, DataSource, SavedAgent } from '../types';
import { click, ev, jsonl, render, unmountAll } from './helpers';

// The service's refusal while a turn of the workspace has not ended
// (api/turndiff.go). The live source keeps its 409 status.
const NOT_READY = 'a turn of this workspace has not ended, so its changes are not ready yet; ask again once it ends (turn.ended)';
const notReady = () => Object.assign(new Error(NOT_READY), { status: 409 });

// turn.ended as the framework records it: keyed on its turn, with no session;
// job_session names the session control gave the turn's job.
function turnEnded(seq: number, turn: string): CockpitEvent {
  const { session: _none, ...e } = ev({ seq, kind: 'turn.ended', turn, state: 'completed', job_session: 'c1' });
  return e as CockpitEvent;
}

// Turn T1 of session c1 is working.
const working = [
  ev({ seq: 1, session: 'c1', kind: 'session.registered', agent: 'claude', agent_id: 'claude', folder: '/w' }),
  ev({ seq: 2, session: 'c1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'edit a.txt', agent_id: 'claude' }),
  ev({ seq: 3, session: 'c1', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
];
// Its end: the last reply, its completion, then the job's end.
const ending = [
  ev({ seq: 4, session: 'c1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'done' }),
  ev({ seq: 5, session: 'c1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
  turnEnded(6, 'T1'),
];

const preview: ApplyPreview = {
  session: 'c1',
  isolated: true,
  unapplied: true,
  turn: 'T1',
  turns: ['T1'],
  count: 2,
  files: [
    { path: 'a.txt', change: 'modified', added: 1, removed: 1, diff: '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-one\n+two\n' },
    { path: 'b.txt', change: 'added', added: 1, removed: 0, diff: '--- /dev/null\n+++ b/b.txt\n@@ -0,0 +1 @@\n+new\n' },
  ],
  conflicts: [],
};

// A live source whose stream can be lost. The service keeps recording while no
// stream is open; those events are never sent, only read on the next start.
function service(base: CockpitEvent[], extra: Partial<DataSource> = {}) {
  let events = [...base];
  let replay = new ReplayDataSource(jsonl(events));
  let send: ((e: CockpitEvent) => void) | null = null;
  const withWorkspace = <T extends { id: string }>(list: T[]) => list.map((s) => ({ ...s, workspace: `ws_${s.id}`, sandbox: true }));
  const keep = (list: CockpitEvent[]) => {
    events = [...events, ...list];
    replay = new ReplayDataSource(jsonl(events));
  };
  const source: DataSource = {
    getSessions: async () => withWorkspace(await replay.getSessions()),
    getTurns: (id) => replay.getTurns(id),
    getTurn: (s, t) => replay.getTurn(s, t),
    // As the live source: the snapshot, then the stream is up.
    subscribe: (cb, onSnapshot, onState) => {
      send = cb;
      replay.getSessions().then((list) => {
        onSnapshot?.(withWorkspace(list));
        onState?.(true);
      });
      return () => {
        if (send === cb) send = null;
      };
    },
    ...extra,
  };
  return {
    source,
    // Recorded, and sent on the stream when one is open.
    record: (...list: CockpitEvent[]) => {
      keep(list);
      for (const e of list) send?.(e);
    },
    // Recorded, then dropped before it was sent.
    lose: (...list: CockpitEvent[]) => keep(list),
    streaming: () => send !== null,
  };
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });

async function mount(svc: ReturnType<typeof service>) {
  const r = await render(<App dataSource={svc.source} />);
  await settle();
  return r;
}

// Hidden for long enough that the tab gives its stream back.
async function hide() {
  await act(async () => setVisibility('hidden'));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(STREAM_HIDDEN_MS + 100);
  });
}

async function show() {
  await act(async () => setVisibility('visible'));
  await settle();
}

// A foot nav row, followed as a person clicks it.
async function follow(c: HTMLElement, text: string) {
  const link = Array.from(c.querySelectorAll('a.side-link')).find((a) => a.textContent?.trim() === text);
  if (!link) throw new Error(`no ${text} link`);
  await act(async () => {
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  });
  await settle();
}

const bar = (c: HTMLElement) => c.querySelector('#c-reply .apply-bar .ab-text')?.textContent ?? null;
const button = (c: ParentNode, text: string) =>
  Array.from(c.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement | undefined;

// The preview the service gives: not ready until the turn has ended.
function previews() {
  const state = { ended: false };
  const getWorkspaceChanges = vi.fn(async (): Promise<ApplyPreview> => {
    if (!state.ended) throw notReady();
    return preview;
  });
  return { state, getWorkspaceChanges };
}

beforeEach(() => {
  vi.useFakeTimers();
  setVisibility('visible');
});

afterEach(() => {
  unmountAll();
  setVisibility('visible');
  window.history.replaceState(null, '', '/');
  vi.useRealTimers();
});

describe('A turn that ends in a gap of the stream', () => {
  it('with the stream open, its turn.ended brings the bar', async () => {
    const p = previews();
    const svc = service(working, { getWorkspaceChanges: p.getWorkspaceChanges });
    const r = await mount(svc);
    expect(bar(r.container)).toBeNull();
    p.state.ended = true;
    await act(async () => svc.record(...ending));
    await settle();
    expect(bar(r.container)).toBe('2 files changed, not applied');
  });

  it('while the tab is hidden long enough to give its stream back: back in view, the bar shows', async () => {
    const p = previews();
    const svc = service(working, { getWorkspaceChanges: p.getWorkspaceChanges });
    const r = await mount(svc);
    await hide();
    expect(svc.streaming()).toBe(false);
    p.state.ended = true;
    svc.record(...ending);
    await show();
    expect(svc.streaming()).toBe(true);
    expect(bar(r.container)).toBe('2 files changed, not applied');
  });

  it('while the Machines page is open: back on the cockpit, the bar shows', async () => {
    const p = previews();
    const svc = service(working, { getWorkspaceChanges: p.getWorkspaceChanges, listRunners: async () => [] });
    const r = await mount(svc);
    await follow(r.container, 'Machines');
    expect(svc.streaming()).toBe(false);
    p.state.ended = true;
    svc.record(...ending);
    await follow(r.container, 'Cockpit');
    expect(svc.streaming()).toBe(true);
    expect(bar(r.container)).toBe('2 files changed, not applied');
  });

  it('whose events the service dropped (events.dropped names the session): the bar shows', async () => {
    const p = previews();
    const svc = service(working, { getWorkspaceChanges: p.getWorkspaceChanges });
    const r = await mount(svc);
    p.state.ended = true;
    svc.lose(...ending);
    const { session: _none, ...dropped } = ev({ seq: 7, kind: 'events.dropped', dropped: 3, sessions: ['c1'] });
    await act(async () => svc.record(dropped as CockpitEvent));
    await settle();
    expect(bar(r.container)).toBe('2 files changed, not applied');
  });
});

describe('What is not a gap of this session', () => {
  it('the stream starting for the first time: the preview is read once', async () => {
    const p = previews();
    p.state.ended = true;
    const svc = service(working, { getWorkspaceChanges: p.getWorkspaceChanges });
    const r = await mount(svc);
    expect(bar(r.container)).toBe('2 files changed, not applied');
    expect(p.getWorkspaceChanges).toHaveBeenCalledTimes(1);
  });

  it('events.dropped of other sessions: this one is not read again', async () => {
    const p = previews();
    p.state.ended = true;
    const svc = service(working, { getWorkspaceChanges: p.getWorkspaceChanges });
    await mount(svc);
    const reads = p.getWorkspaceChanges.mock.calls.length;
    const { session: _none, ...dropped } = ev({ seq: 7, kind: 'events.dropped', dropped: 1, sessions: ['c2'] });
    await act(async () => svc.record(dropped as CockpitEvent));
    await settle();
    expect(p.getWorkspaceChanges.mock.calls.length).toBe(reads);
  });
});

describe('Apply waiting for a turn to finish', () => {
  it('comes back after a gap that held the turn.ended', async () => {
    let refuse = true;
    const applyWorkspace = vi.fn(async (): Promise<ApplyState> => {
      if (refuse) throw notReady();
      return { state: 'applied' } as ApplyState;
    });
    const svc = service(working, { getWorkspaceChanges: vi.fn(async () => preview), applyWorkspace });
    const r = await mount(svc);
    await click(r.container.querySelector('#c-reply .apply-bar .ab-review'));
    await settle();
    const panel = () => r.container.querySelector('#right.apply-panel')!;
    await click(button(panel(), 'Apply'));
    await settle();
    expect(panel().textContent).toContain(TURN_FINISHING);
    await hide();
    refuse = false;
    svc.record(...ending);
    await show();
    expect(panel().textContent).not.toContain(TURN_FINISHING);
    expect(button(panel(), 'Apply')!.disabled).toBe(false);
  });

  it('stays held after a gap when the read again finds the turn still not ready', async () => {
    let ready = true;
    const getWorkspaceChanges = vi.fn(async (): Promise<ApplyPreview> => {
      if (!ready) throw notReady();
      return preview;
    });
    const applyWorkspace = vi.fn(async (): Promise<ApplyState> => {
      throw notReady();
    });
    const svc = service(working, { getWorkspaceChanges, applyWorkspace });
    const r = await mount(svc);
    await click(r.container.querySelector('#c-reply .apply-bar .ab-review'));
    await settle();
    const panel = () => r.container.querySelector('#right.apply-panel')!;
    await click(button(panel(), 'Apply'));
    await settle();
    expect(panel().textContent).toContain(TURN_FINISHING);
    // The gap holds no turn.ended: the turn is still finishing.
    await hide();
    ready = false;
    const reads = getWorkspaceChanges.mock.calls.length;
    await show();
    expect(getWorkspaceChanges.mock.calls.length).toBeGreaterThan(reads);
    expect(panel().textContent).toContain(TURN_FINISHING);
  });
});

describe('Settings changed during a gap', () => {
  it('an agent renamed while the tab is hidden has its new name back in view', async () => {
    let name = 'Builder';
    const listAgents = vi.fn(async (): Promise<SavedAgent[]> => [{ id: 'claude', name, harness: 'claude', access: 'subscription' }]);
    const svc = service(working, { listAgents });
    const r = await mount(svc);
    const agents = () => r.container.querySelector('#agents')?.textContent ?? '';
    expect(agents()).toContain('Builder');
    await hide();
    name = 'Reviewer';
    const { session: _none, ...renamed } = ev({ seq: 7, kind: 'settings.changed', setting: 'agents', keys: ['claude.name'] });
    svc.record(renamed as CockpitEvent);
    await show();
    expect(agents()).toContain('Reviewer');
  });

  it('the Settings page shows a rule changed while the tab was hidden, back in view', async () => {
    // The settings as the service holds them; a change moves the version on.
    const held = { version: 3, forbid: ['git push'] };
    const policy = (): Policy => ({ allow: [], ask: [], forbid: [...held.forbid], isolation: 'auto' });
    const versioned = <T,>(value: T, etag: string) => ({ value, etag, version: held.version });
    const svc = service(working, {
      getSettings: async () => versioned({ version: held.version } as SettingsInfo, `"${held.version}"`),
      getPolicy: async () => versioned(policy(), `"p${held.version}"`),
      patchPolicy: async () => versioned(policy(), `"p${held.version}"`),
      getInstructions: async () => versioned('Be brief.', '"i"'),
      putInstructions: async (t: string) => versioned(t, '"i"'),
    });
    const elsewhere = (forbid: string[]) => {
      held.version++;
      held.forbid = forbid;
      const { session: _none, ...e } = ev({ seq: 6 + held.version, kind: 'settings.changed', setting: 'permissions', keys: ['forbid'], settings_version: held.version });
      svc.record(e as CockpitEvent);
    };
    window.history.replaceState(null, '', '/settings#sandbox');
    const r = await mount(svc);
    const forbid = () => (r.container.querySelector('textarea[name="forbid"], input[name="forbid"]') as HTMLTextAreaElement | null)?.value;
    expect(forbid()).toBe('git push');
    // A change on the stream: the page reads it, and knows its version.
    await act(async () => elsewhere(['git push', 'rm -rf']));
    await settle();
    expect(forbid()).toBe('git push\nrm -rf');
    // One made while the tab is hidden: its settings.changed is never sent.
    await hide();
    elsewhere(['git push']);
    await show();
    expect(forbid()).toBe('git push');
  });
});
