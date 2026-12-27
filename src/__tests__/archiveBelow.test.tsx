// @vitest-environment jsdom
// An archive takes the open sessions below, at any depth (0.7.5): how many the
// confirm says, the rows that hide at once, and the note that names the one a
// session was archived with.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { goesWithLine } from '../components/ConvoColumn';
import { ApiKey, KeyPolicy, listsEverySession, readsEverySession } from '../data/apiKeys';
import { archiveFacts, archiveReason, ArchiveSaid, eventSaid, saidAfter, withSaid } from '../data/lifecycle';
import { goesWith } from '../data/tree';
import { CockpitEvent, DataSource, SessionSummary } from '../types';
import { click, ev, flush, liveReplay, render, until } from './helpers';

const row = (id: string, by?: string, more: Partial<SessionSummary> = {}) => ({ id, title: id, opened_by: by, ...more }) as SessionSummary;

// The service's own test tree (store/archive_test.go).
const TREE = [row('top'), row('p', 'top'), row('k', 'p'), row('mid', 'p'), row('deep', 'mid'), row('beside', 'top'), row('other')];

describe('the open sessions below', () => {
  it('counts at any depth, and no other', () => {
    expect(goesWith(TREE, 'p')).toEqual(['k', 'mid', 'deep']);
    expect(goesWith(TREE, 'top')).toHaveLength(5);
    expect(goesWith(TREE, 'other')).toEqual([]);
  });

  it('counts below an archived one, and not the archived one', () => {
    const rows = TREE.map((s) => (s.id === 'mid' ? { ...s, archived: true } : s));
    expect(goesWith(rows, 'p')).toEqual(['k', 'deep']);
  });

  it('counts one whose turn still runs, and a command', () => {
    const rows = [row('p'), row('k', 'p', { open: true, state: 'working' }), row('sh', 'p', { agent: 'shell' })];
    expect(goesWith(rows, 'p')).toEqual(['k', 'sh']);
  });

  it('ends on a circle', () => {
    expect(goesWith([row('a', 'b'), row('b', 'a')], 'a')).toEqual(['b']);
    expect(goesWith([row('a', 'b'), row('b', 'a'), row('c')], 'c')).toEqual([]);
  });

  it('follows who opened a session, never whose its first turn was', () => {
    const origin = (kind: 'asked' | 'result', session: string) => ({ origin: { kind, session } });
    expect(goesWith([row('p'), row('q'), row('x', 'p', origin('asked', 'q')), row('y', 'p', origin('result', 'q'))], 'p')).toEqual(['x', 'y']);
    expect(goesWith([row('p'), row('x', undefined, origin('asked', 'p'))], 'p')).toEqual([]);
  });

  it('says it in one line, with no number it cannot be sure of', () => {
    expect(goesWithLine(0, true)).toBeUndefined();
    expect(goesWithLine(1, true)).toBe('1 session it opened goes with it.');
    expect(goesWithLine(3, true)).toBe('3 sessions it opened go with it.');
    expect(goesWithLine(3, false)).toBe('Any open session it opened goes with it.');
  });
});

describe('whether the key lists every session', () => {
  it.each<[KeyPolicy | undefined, boolean]>([
    [{}, true],
    [{ forbid: [{ action: 'write' }, { action: 'read', on: 'Agent::x' }] }, true],
    [{ allow: [{ action: 'read' }, { action: 'write' }] }, true],
    [{ allow: [{ action: 'write' }] }, false],
    [{ allow: [{ action: 'read', except: ['Session::a'] }] }, false],
    [{ forbid: [{ action: 'read', on: 'Session::a' }] }, false],
    [{ forbid: [{ action: 'listSessions' }] }, false],
    [undefined, false],
  ])('%j: %s', (policy, yes) => expect(readsEverySession(policy)).toBe(yes));

  it('asks of the keys above too, and an unread one is a no', async () => {
    const key = (id: string, policy: KeyPolicy, inherits?: string[]) => ({ id, name: id, policy, inherits }) as ApiKey;
    const api = (me: ApiKey, list: () => Promise<ApiKey[]>, offered = true) => ({ offered: async () => offered, me: async () => me, list });
    const me = key('me', {}, ['up']);
    expect(await listsEverySession(api(me, async () => [key('up', {})]))).toBe(true);
    expect(await listsEverySession(api(me, async () => [key('up', { forbid: [{ action: 'read' }] })]))).toBe(false);
    expect(await listsEverySession(api(me, async () => []))).toBe(false);
    expect(await listsEverySession(api(me, async () => Promise.reject(new Error('no'))))).toBe(false);
    expect(await listsEverySession(api(me, async () => [], false))).toBe(true);
  });
});

describe('what was said of an archive before the list says it', () => {
  const rows = [row('p'), row('b', 'p')];
  const click = (sessions: string[], settled?: number): ArchiveSaid => ({ key: Symbol(), sessions, archived: true, settled });
  const hidden = (said: readonly ArchiveSaid[], list = rows) => withSaid(list, said).filter((s) => s.archived).map((s) => s.id);

  it('a slow save holds through every list read until one begun after its answer', () => {
    const saving = [click(['p', 'b'])];
    expect(hidden(saidAfter(saving, 9))).toEqual(['p', 'b']);
    // Two reads had begun when it was answered.
    const saved = [click(['p', 'b'], 2)];
    expect(hidden(saidAfter(saved, 2))).toEqual(['p', 'b']);
    expect(saidAfter(saved, 3)).toEqual([]);
  });

  it('two at once: the one taken back leaves the other', () => {
    const [first, second] = [click(['p', 'b']), click(['b'])];
    expect(hidden([first, second].filter((s) => s !== second))).toEqual(['p', 'b']);
    expect(hidden([first, second].filter((s) => s !== first))).toEqual(['b']);
  });

  it('a session brought back meanwhile stays back, before and after the late answer', () => {
    let said: readonly ArchiveSaid[] = eventSaid([click(['p', 'b'])], 'b', false, 1);
    expect(hidden(said)).toEqual(['p']);
    // The list read after the event ends the event's word, not the click's.
    said = saidAfter(said, 2);
    expect(hidden(said)).toEqual(['p']);
    said = said.map((s) => ({ ...s, settled: 2 }));
    expect(hidden(said)).toEqual(['p']);
    expect(saidAfter(said, 3)).toEqual([]);
  });
});

describe('the archive on screen', () => {
  afterEach(() => vi.restoreAllMocks());
  // p, with a below it and b below a; q beside them. All the person's to see:
  // b2 is asked by q.
  const asked = (session: string, by: string) => ev({ session, kind: 'turn.started', turn: `T-${session}`, text: session, agent: 'claude', folder: '/w', origin: { kind: 'asked', session: by, turn: 'T' } } as never);
  const events: CockpitEvent[] = [
    ev({ session: 'q', kind: 'turn.started', turn: 'T-q', text: 'q', agent: 'claude', folder: '/w' }),
    asked('b', 'a'),
    asked('a', 'p'),
    ev({ session: 'p', kind: 'turn.started', turn: 'T-p', text: 'p', agent: 'claude', folder: '/w' }),
  ];

  const OPENER: Record<string, string> = { a: 'p', b: 'a' };
  const ok = async () => 'ok' as const;
  // stored: the archived sessions, as the service's list says them.
  async function open(archiveSession: DataSource['archiveSession'], extra: Partial<DataSource> = {}) {
    const stored = new Set<string>();
    const getSessions = vi.fn(async () => (await lr.replay().getSessions()).map((s) => ({ ...s, opened_by: OPENER[s.id], archived: stored.has(s.id) || undefined })));
    const lr: ReturnType<typeof liveReplay> = liveReplay(events, {
      getSessions,
      archiveRemoves: async () => true,
      ...extra,
      archiveSession: async (id, on) => {
        const r = await archiveSession!(id, on);
        if (r === 'ok') for (const x of on && id === 'p' ? ['p', 'a', 'b'] : [id]) on ? stored.add(x) : stored.delete(x);
        return r;
      },
    });
    const subscribe = lr.source.subscribe!;
    lr.source.subscribe = (cb, onSnapshot, onUp) => subscribe(cb, () => void getSessions().then((l) => onSnapshot?.(l)), onUp);
    window.history.replaceState(null, '', '/');
    const r = await render(<App dataSource={lr.source} />);
    const c = r.container;
    const card = (id: string) => c.querySelector(`#sessions [data-session="${id}"]`);
    await until(() => !!card('p') && !!card('q'), 'the rows');
    await click(card('p')!.querySelector('.row-name') ?? card('p'));
    await until(() => (c.querySelector('#convo') as HTMLElement)?.dataset.session === 'p', 'p on screen');
    return { ...lr, r, c, card, stored, getSessions, ask: () => c.querySelector('.archive-ask'), btn: () => c.querySelector('#c-head .c-archive')! };
  }
  const toMap = async (c: HTMLElement) => {
    await click(c.querySelector('.list-map'));
    await flush();
    return [...c.querySelectorAll('.map-level > .map-node')].map((n) => n.getAttribute('data-session'));
  };

  it('says how many go, and hides their rows at once, before the save answers', async () => {
    let answer!: (r: 'ok') => void;
    const s = await open(vi.fn(() => new Promise<'ok'>((ok) => (answer = ok))));
    await click(s.btn());
    await flush();
    expect(s.ask()!.querySelector('.goes-with')!.textContent).toBe('2 sessions it opened go with it.');
    await click(s.ask()!.querySelector('.confirm-go'));
    expect(s.card('p')).toBeNull();
    expect(s.card('q')).not.toBeNull();
    // The confirm still says what it asked.
    expect(s.ask()!.querySelector('.goes-with')!.textContent).toBe('2 sessions it opened go with it.');
    await act(async () => answer('ok'));
    await flush();
    expect(s.ask()).toBeNull();
    expect(s.card('p')).toBeNull();
    s.r.unmount();
  });

  it('a refused archive brings every row back, with the API’s words', async () => {
    let refuse!: (e: Error) => void;
    const s = await open(vi.fn(() => new Promise<'ok'>((_, no) => (refuse = no))));
    await click(s.btn());
    await flush();
    await click(s.ask()!.querySelector('.confirm-go'));
    expect(s.card('p')).toBeNull();
    await act(async () => refuse(new Error('not yours to archive')));
    await flush();
    expect(s.card('p')).not.toBeNull();
    expect(s.ask()!.querySelector('.confirm-refused')!.textContent).toBe('not yours to archive');
    expect(s.ask()!.querySelector('.goes-with')!.textContent).toBe('2 sessions it opened go with it.');
    s.r.unmount();
  });

  it('bringing it back brings back that one: the next archive takes none', async () => {
    const archiveSession = vi.fn(async () => 'ok' as const);
    const s = await open(archiveSession);
    await click(s.btn());
    await flush();
    await click(s.ask()!.querySelector('.confirm-go'));
    await flush();
    await click(s.btn());
    await flush();
    expect(archiveSession.mock.calls).toEqual([['p', true], ['p', false]]);
    expect(s.card('p')).not.toBeNull();
    await click(s.btn());
    await flush();
    expect(s.ask()!.querySelector('.goes-with')).toBeNull();
    await click(s.ask()!.querySelector('.dlg-cancel'));
    // A message brings one below back: it counts again.
    s.stored.delete('b');
    await act(async () => s.push(ev({ session: 'b', kind: 'session.archived', archive_why: 'message' })));
    await click(s.btn());
    await flush();
    expect(s.ask()!.querySelector('.goes-with')!.textContent).toBe('1 session it opened goes with it.');
    s.r.unmount();
  });

  it('a session brought back while the save is slow is not hidden by the late answer', async () => {
    let answer!: (r: 'ok') => void;
    const s = await open(() => new Promise<'ok'>((done) => (answer = done)));
    await click(s.btn());
    await flush();
    await click(s.ask()!.querySelector('.confirm-go'));
    // The service has it all; a message brings p back; then the answer comes.
    await act(async () => s.push(ev({ session: 'p', kind: 'session.archived', archive_why: 'message' })));
    expect(s.card('p')).not.toBeNull();
    const reads = s.getSessions.mock.calls.length;
    s.getSessions.mockImplementation(async () => (await s.replay().getSessions()).map((x) => ({ ...x, opened_by: OPENER[x.id], archived: x.id === 'a' || undefined })));
    await act(async () => answer('ok'));
    await until(() => s.getSessions.mock.calls.length > reads, 'the list read after the save');
    await flush();
    expect(s.card('p')).not.toBeNull();
    expect(s.btn().textContent).toBe('Archive');
    // b came back too, with no event heard: the list has the last word.
    await click(s.btn());
    await flush();
    expect(s.ask()!.querySelector('.goes-with')!.textContent).toBe('1 session it opened goes with it.');
    s.r.unmount();
  });

  it('names no number when the key may not list every session', async () => {
    const key = { id: 'me', name: 'me', policy: { forbid: [{ action: 'read', on: 'Session::x' }] } } as ApiKey;
    const no = async () => Promise.reject(new Error('no'));
    const s = await open(vi.fn(), { takesKeyPolicy: async () => true, listApiKeys: async () => [], ownApiKey: async () => key, createApiKey: no, updateApiKey: no, apiKeyMade: no, revokeApiKey: no } as Partial<DataSource>);
    await click(s.btn());
    await flush();
    expect(s.ask()!.querySelector('.goes-with')!.textContent).toBe('Any open session it opened goes with it.');
    s.r.unmount();
  });

  it('a session archived with another names it in its note', async () => {
    const mark = ev({ id: 'e_b', session: 'b', kind: 'session.archived', archived: true, archive_why: 'person', archived_with: 'p' } as never);
    const s = await open(ok, { getArchiveEvents: async () => [mark] });
    await act(async () => s.push(ev({ session: 'p', kind: 'session.renamed', title: 'The plan' })));
    s.stored.add('b');
    await act(async () => s.push(mark));
    const map = await toMap(s.c);
    expect(map).toContain('p');
    const fold = s.c.querySelector('.map-more');
    if (fold) await click(fold);
    const fold2 = [...s.c.querySelectorAll('.map-more')].find((b) => /finished$/.test(b.textContent!));
    if (fold2) await click(fold2);
    await click(s.c.querySelector('.map-node[data-session="b"] .map-title'));
    await until(() => !!s.c.querySelector('.archived-note'), 'the note');
    await until(() => s.c.querySelector('.archived-note')!.textContent!.startsWith('Archived with The plan.'), 'the name');
    s.r.unmount();
  });

  it('a session it cannot name goes by its whole id', () => {
    const facts = archiveFacts([ev({ session: 'b', kind: 'session.archived', archived: true, archive_why: 'person', archived_with: '5e7d3ab9cfae753b' } as never)])!;
    expect(archiveReason(facts, undefined)).toBe('Archived with 5e7d3ab9cfae753b.');
  });
});
