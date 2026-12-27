// @vitest-environment jsdom
// The session lifecycle of 0.7.2: an archive removes the session's home and
// copy, so it asks once; the archived session says what went and why; a
// message brings it back; a removed agent's own home goes too. On an older
// service all of it is as it was (archive.test.tsx).
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AgentsColumn } from '../components/AgentsColumn';
import { archiveLine } from '../components/ConvoColumn';
import { archiveFacts, archiveReason, archiveRemoves, diskSize } from '../data/lifecycle';
import { LiveDataSource } from '../data/LiveDataSource';
import { CockpitEvent, DataSource, RunnerInfo, SavedAgent, SessionSummary } from '../types';
import { click, ev, flush, liveReplay, render, until } from './helpers';

const DAY = 86_400_000;
const NEON = 'con_aaaaaaaaaaaaaaaa';
const MAC = 'con_bbbbbbbbbbbbbbbb';
const finished = [
  ev({ seq: 1, session: 'c1', kind: 'session.registered', agent: 'claude', folder: '/w' }),
  ev({ seq: 2, session: 'c1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'edit a.txt' }),
  ev({ seq: 3, session: 'c1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
];
const LAST = finished[2].time;
const after = (ms: number) => new Date(Date.parse(LAST) + ms).toISOString();

const archived = (o: Partial<CockpitEvent> = {}) => ev({ id: 'evt_arch', seq: 10, session: 'c1', kind: 'session.archived', archived: true, archive_why: 'person', ...o });
const removed = (machine: string, r: Record<string, unknown>, o: Partial<CockpitEvent> = {}) =>
  ev({ seq: 11, session: 'c1', kind: 'files.removed', machine, removed: { reason: 'person', event: 'evt_arch', home: false, copy: false, ...r }, ...o });

// A service with these archive events; mode copy unless told.
async function open(opts: { events?: CockpitEvent[]; row?: Partial<SessionSummary>; extra?: Partial<DataSource> } = {}) {
  let events = opts.events ?? [];
  // The service's own word, which its list says.
  let stored: boolean | undefined;
  const archiveSession = vi.fn(async (_id: string, on: boolean) => {
    stored = on || undefined;
    return 'ok' as const;
  });
  const getArchiveEvents = vi.fn(async (_id: string) => events);
  const base = liveReplay(finished);
  const rows = async () => (await base.source.getSessions()).map((s) => ({ ...s, sandbox: true, mode: 'copy' as const, last: LAST, archived: stored, ...opts.row }));
  const lr = liveReplay(finished, {
    getSessions: rows,
    archiveSession,
    getArchiveEvents,
    archiveRemoves: async () => true,
    ...opts.extra,
  });
  // liveReplay's snapshot is the recorded one: hand over the rows above.
  const subscribe = lr.source.subscribe!;
  let restart = async () => {};
  lr.source.subscribe = (cb, onSnapshot, onUp) => {
    restart = async () => onSnapshot?.(await rows());
    return subscribe(cb, () => void restart(), onUp);
  };
  const r = await render(<App dataSource={lr.source} />);
  await flush();
  await flush();
  const c = r.container;
  return {
    ...lr,
    r,
    c,
    archiveSession,
    getArchiveEvents,
    // A message brought it back.
    broughtBack: () => void (stored = undefined),
    // The stream starts over from a new snapshot of the rows.
    restart: () => act(() => restart()),
    set: (e: CockpitEvent[]) => void (events = e),
    btn: () => c.querySelector('#c-head .c-archive') as HTMLButtonElement,
    ask: () => c.querySelector('.archive-ask'),
    note: () => c.querySelector('.archived-note'),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Archive, where it removes files', () => {
  it('says what goes and how it comes back, and asks once before it runs', async () => {
    const s = await open();
    await click(s.btn());
    await flush();
    expect(s.archiveSession).not.toHaveBeenCalled();
    const line = s.ask()!.querySelector('.nd-note')!.textContent!;
    expect(line).toBe('It leaves the list, and work in its copy that was not applied is lost, unless another open session shares the copy. To bring it back, unarchive it.');
    await click(s.ask()!.querySelector('.confirm-go'));
    await flush();
    expect(s.archiveSession.mock.calls).toEqual([['c1', true]]);
    expect(s.ask()).toBeNull();
    expect(s.btn().textContent).toBe('Unarchive');
    s.r.unmount();
  });

  it('Cancel archives nothing', async () => {
    const s = await open();
    await click(s.btn());
    await flush();
    await click(s.ask()!.querySelector('.dlg-cancel'));
    expect(s.ask()).toBeNull();
    expect(s.archiveSession).not.toHaveBeenCalled();
    s.r.unmount();
  });

  it('a refusal shows the API words in the confirm', async () => {
    const s = await open({ extra: { archiveSession: async () => Promise.reject(new Error("only a person's API key archives a session")) } });
    await click(s.btn());
    await flush();
    await click(s.ask()!.querySelector('.confirm-go'));
    await flush();
    expect(s.ask()!.querySelector('.confirm-refused')!.textContent).toBe("only a person's API key archives a session");
    s.r.unmount();
  });

  it('a Direct session has no copy, so nothing is said of one', async () => {
    const s = await open({ row: { sandbox: false, mode: 'direct' } });
    await click(s.btn());
    await flush();
    expect(s.ask()!.querySelector('.nd-note')!.textContent).toBe(archiveLine('direct'));
    expect(archiveLine('direct')).toBe('It leaves the list. To bring it back, unarchive it.');
    s.r.unmount();
  });

  it('when it is not known what an archive does, nothing is archived and the error shows', async () => {
    const s = await open({ extra: { archiveRemoves: async () => Promise.reject(new Error('the store could not be read')) } });
    await click(s.btn());
    await flush();
    expect(s.archiveSession).not.toHaveBeenCalled();
    expect(s.c.querySelector('#c-head .c-act-error')!.textContent).toBe('the store could not be read');
    s.r.unmount();
  });

  it('on an older service it is a direct toggle with the old words, and reads no archive events', async () => {
    const s = await open({ extra: { archiveRemoves: async () => false } });
    expect(s.btn().title).toBe('Hide this session from the list (nothing is removed)');
    await click(s.btn());
    await flush();
    expect(s.ask()).toBeNull();
    expect(s.archiveSession.mock.calls).toEqual([['c1', true]]);
    expect(s.btn().title).toBe('Show this session in the list again');
    expect(s.note()).toBeNull();
    expect(s.getArchiveEvents).not.toHaveBeenCalled();
    s.r.unmount();
  });
});

describe('An archived session', () => {
  const runners = [{ id: NEON, machine: NEON, name: 'neon', role: 'runner', online: true, last_seen: LAST, labels: [] }] as unknown as RunnerInfo[];

  async function openArchived(events: CockpitEvent[], row: Partial<SessionSummary> = {}) {
    const s = await open({ events, row, extra: { listRunners: async () => runners } as Partial<DataSource> });
    await click(s.btn());
    await flush();
    await click(s.ask()!.querySelector('.confirm-go'));
    await flush();
    await flush();
    return s;
  }

  it('says it was archived by hand and what each machine removed, a machine with no name by its whole id', async () => {
    const s = await openArchived([
      archived(),
      removed(NEON, { home: true, home_bytes: 12_400_000, copy: true, copy_bytes: 340_000_000 }),
      removed(MAC, { home: true, error: 'permission denied' }),
    ]);
    const t = s.note()!.textContent!;
    expect(t).toContain('Archived by hand.');
    expect(s.c.querySelector(`[data-machine="${NEON}"]`)!.textContent).toMatch(/: removed its home \(12 MB\) and its copy \(340 MB\)$/);
    expect(s.c.querySelector(`[data-machine="${MAC}"]`)!.textContent).toBe(`${MAC}: removed its home; not removed: permission denied`);
    s.r.unmount();
  });

  it('Unarchive says the session comes back with a fresh copy, and so may a message', async () => {
    const s = await openArchived([archived(), removed(NEON, { copy: true })]);
    expect(s.btn().title).toBe('Bring this session back with a fresh copy');
    expect(s.note()!.textContent).toContain('Unarchive it or send a message to bring it back with a fresh copy.');
    // Unarchive removes nothing, so it does not ask.
    await click(s.btn());
    await flush();
    expect(s.archiveSession).toHaveBeenLastCalledWith('c1', false);
    expect(s.note()).toBeNull();
    s.r.unmount();
  });

  it('a copy that stayed says why, and no fresh copy is promised', async () => {
    const s = await openArchived([archived(), removed(NEON, { home: true, kept: 'the copy stays: another session is open' })]);
    expect(s.note()!.textContent).toContain('removed its home; the copy stays: another session is open');
    expect(s.note()!.textContent).not.toContain('fresh copy');
    expect(s.btn().title).toBe('Show this session in the list again');
    s.r.unmount();
  });

  it('reads again when a machine says what it removed, which is no activity of the session', async () => {
    const s = await openArchived([archived()]);
    expect(s.note()!.textContent).toContain('No machine has removed its files yet.');
    const e = removed(NEON, { copy: true }, { time: after(30 * DAY) });
    s.set([archived(), e]);
    await act(async () => s.push(e));
    await until(() => !!s.note()?.textContent?.includes('removed its copy'), 'the removal');
    s.r.unmount();
  });

  it('a message that brings it back (session.archived, archived false) undoes the click', async () => {
    const s = await openArchived([archived()]);
    expect(s.btn().textContent).toBe('Unarchive');
    s.broughtBack();
    await act(async () => s.push(ev({ seq: 20, session: 'c1', kind: 'session.archived', archive_why: 'message' })));
    await until(() => s.btn().textContent === 'Archive', 'the session back');
    expect(s.note()).toBeNull();
    s.r.unmount();
  });

  it('a session brought back while the stream was away is back once the stream starts over', async () => {
    const s = await openArchived([archived()]);
    expect(s.btn().textContent).toBe('Unarchive');
    // No session.archived is heard: the new snapshot alone says it is back.
    s.broughtBack();
    await s.restart();
    await flush();
    expect(s.btn().textContent).toBe('Archive');
    expect(s.note()).toBeNull();
    s.r.unmount();
  });

  it('an archive from before 0.7.2 removed nothing: no note, and it comes back as it was', async () => {
    const s = await openArchived([archived({ archive_why: undefined })]);
    expect(s.note()).toBeNull();
    expect(s.btn().title).toBe('Show this session in the list again');
    s.r.unmount();
  });
});

describe('the archive facts', () => {
  it('names the idle days, from the last activity to the archive', () => {
    const facts = (days: number) => archiveFacts([archived({ archive_why: 'retention', time: after(days * DAY) })])!;
    expect(archiveReason(facts(8.4), LAST)).toBe('Archived after 8 idle days.');
    expect(archiveReason(facts(1), LAST)).toBe('Archived after 1 idle day.');
    expect(archiveReason(facts(8), undefined)).toBe('Archived because it was idle.');
  });

  it('counts only the removals of the archive that stands', () => {
    const old = removed(NEON, { event: 'evt_before', copy: true });
    expect(archiveFacts([archived({ id: 'evt_before' }), old, archived({ archived: undefined, archive_why: 'message' })])).toBeNull();
    expect(archiveFacts([archived({ id: 'evt_before' }), old, archived()])!.machines).toEqual([]);
  });

  it('says a size plainly', () => {
    expect([0, 999, 1500, 12_400_000, 999_900_000, 2_340_000_000].map(diskSize)).toEqual(['0 B', '999 B', '1.5 KB', '12 MB', '1 GB', '2.3 GB']);
  });
});

describe('what the service says', () => {
  const describing = (kinds: string[]) => ({ components: { schemas: { EventFields: { properties: { kind: { anyOf: [{ enum: kinds }, { type: 'string' }] } } } } } });

  it('an archive removes files only where the description lists files.removed', () => {
    expect(archiveRemoves(describing(['session.archived', 'files.removed']))).toBe(true);
    expect(archiveRemoves(describing(['session.archived']))).toBe(false);
    expect(archiveRemoves(undefined)).toBe(false);
  });

  function service(state: { build: string; kinds?: string[]; status?: number }) {
    const urls: string[] = [];
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      urls.push(url.replace('http://svc/api/v0', ''));
      if (init?.body) bodies.push(JSON.parse(String(init.body)));
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
      if (url.endsWith('/version')) return json({ version: state.build });
      if (url.endsWith('/openapi.json')) return state.kinds ? json(describing(state.kinds)) : json({ error: 'no' }, state.status ?? 404);
      if (url.includes('/events?')) return json({ store: 'st', events: [archived()], next_after: null });
      return json({});
    });
    return { urls, bodies, src: new LiveDataSource({ baseUrl: 'http://svc' }) };
  }

  it('is asked again once another build answers', async () => {
    const state = { build: 'a', kinds: ['session.archived'] };
    const { src } = service(state);
    expect(await src.archiveRemoves()).toBe(false);
    state.build = 'b';
    state.kinds = ['session.archived', 'files.removed'];
    expect(await src.archiveRemoves()).toBe(true);
  });

  it('a service with no description is an older one; a failed read is not an answer', async () => {
    expect(await service({ build: 'a' }).src.archiveRemoves()).toBe(false);
    await expect(service({ build: 'a', status: 500 }).src.archiveRemoves()).rejects.toThrow();
  });

  it('reads the two kinds only, and archives with archived, never the retired closed', async () => {
    const { src, urls, bodies } = service({ build: 'a' });
    expect(await src.getArchiveEvents('c1')).toHaveLength(1);
    expect(urls[0]).toBe('/sessions/c1/events?kind=session.archived%2Cfiles.removed&limit=1000');
    await src.archiveSession('c1', true);
    await src.archiveSession('c1', false);
    expect(bodies).toEqual([{ archived: true }, { archived: false }]);
  });
});

describe('Remove an agent', () => {
  const agent = (home?: string) => ({ id: 'a_1', name: 'Ann', harness: 'claude', access: 'subscription', home }) as unknown as SavedAgent;
  async function line(home?: string) {
    const r = await render(<AgentsColumn foot={{ nav: {} }} agents={[agent(home)]} onRemoveAgent={async () => {}} />);
    await click(r.container.querySelector('.act-remove'));
    const said = [...r.container.querySelectorAll('.ag-remove-ask .nd-note p')].map((p) => p.textContent);
    r.unmount();
    return said;
  }

  it('says what goes and that it cannot be undone, and speaks of a home only when it has its own', async () => {
    const undone = 'This cannot be undone.';
    expect(await line('agent')).toEqual(['This removes its key and its own home, and its sessions take no more turns; their history stays.', undone]);
    expect(await line('person')).toEqual(['This removes its key, and its sessions take no more turns; their history stays.', undone]);
  });
});
