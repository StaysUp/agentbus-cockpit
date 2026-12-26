// @vitest-environment jsdom
// An archive takes the open sessions below, at any depth (0.7.5): how many the
// confirm says, the rows that hide at once, and the note that names the one a
// session was archived with.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { goesWithLine } from '../components/ConvoColumn';
import { ApiKey, KeyPolicy, listsEverySession, readsEverySession } from '../data/apiKeys';
import { archiveFacts, archiveReason } from '../data/lifecycle';
import { goesWith } from '../data/tree';
import { CockpitEvent, DataSource, SessionSummary } from '../types';
import { click, ev, flush, liveReplay, render, until } from './helpers';

const row = (id: string, by?: string, more: Partial<SessionSummary> = {}) =>
  ({ id, title: id, ...(by ? { origin: { kind: 'asked', session: by } } : {}), ...more }) as SessionSummary;

// The service's own test tree (store/archive_test.go).
const TREE = [row('top'), row('p', 'top'), row('k', 'p'), row('mid', 'p'), row('deep', 'mid'), row('beside', 'top'), row('other')];

describe('the open sessions below', () => {
  it('counts at any depth, and no other', () => {
    expect(goesWith(TREE, 'p')).toEqual({ ids: ['k', 'mid', 'deep'], whole: true });
    expect(goesWith(TREE, 'top').ids).toHaveLength(5);
    expect(goesWith(TREE, 'other')).toEqual({ ids: [], whole: true });
  });

  it('counts below an archived one, and not the archived one', () => {
    const rows = TREE.map((s) => (s.id === 'mid' ? { ...s, archived: true } : s));
    expect(goesWith(rows, 'p').ids).toEqual(['k', 'deep']);
  });

  it('counts one whose turn still runs, and a command', () => {
    const rows = [row('p'), row('k', 'p', { open: true, state: 'working' }), row('sh', 'p', { agent: 'shell' })];
    expect(goesWith(rows, 'p').ids).toEqual(['k', 'sh']);
  });

  it('ends on a circle', () => {
    expect(goesWith([row('a', 'b'), row('b', 'a')], 'a').ids).toEqual(['b']);
    expect(goesWith([row('a', 'b'), row('b', 'a'), row('c')], 'c').ids).toEqual([]);
  });

  it('is not whole when an open one was asked by a session the list lacks, or its row does not say by whom', () => {
    expect(goesWith([row('p'), row('x', 'unseen')], 'p')).toEqual({ ids: [], whole: false });
    expect(goesWith([row('p'), row('x', 'unseen', { archived: true })], 'p').whole).toBe(true);
    expect(goesWith([row('p'), row('x', undefined, { origin: { kind: 'result', session: 'p' } })], 'p')).toEqual({ ids: [], whole: false });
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

  async function open(archiveSession: DataSource['archiveSession'], extra: Partial<DataSource> = {}) {
    const lr = liveReplay(events, { archiveSession, archiveRemoves: async () => true, ...extra });
    window.history.replaceState(null, '', '/');
    const r = await render(<App dataSource={lr.source} />);
    const c = r.container;
    const card = (id: string) => c.querySelector(`#sessions [data-session="${id}"]`);
    await until(() => !!card('p') && !!card('q'), 'the rows');
    await click(card('p')!.querySelector('.row-name') ?? card('p'));
    await until(() => (c.querySelector('#convo') as HTMLElement)?.dataset.session === 'p', 'p on screen');
    return { ...lr, r, c, card, ask: () => c.querySelector('.archive-ask'), btn: () => c.querySelector('#c-head .c-archive')! };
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
    await act(async () => s.push(ev({ session: 'b', kind: 'session.archived', archive_why: 'message' })));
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
    const s = await open(vi.fn(async () => 'ok' as const), { getArchiveEvents: async () => [mark] });
    await act(async () => s.push(ev({ session: 'p', kind: 'session.renamed', title: 'The plan' })));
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
