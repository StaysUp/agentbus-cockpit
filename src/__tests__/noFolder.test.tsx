// @vitest-environment jsdom
// A session started with no folder (0.7.5): every place that shows a session's
// folder says "No folder", never its scratch path, and nothing that needs a
// folder or a copy is offered.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { archiveLine, sessionWhere } from '../components/ConvoColumn';
import { modeRefused } from '../data/agentMode';
import { archiveFacts, removedWords } from '../data/lifecycle';
import { LiveDataSource } from '../data/LiveDataSource';
import { DataSource, placeOf, RunnerInfo, SavedAgent, SessionSummary } from '../types';
import { click, ev, flush, liveReplay, render, until } from './helpers';

const NEON = 'con_aaaaaaaaaaaaaaaa';
const SCRATCH = '/data/scratch/c1';
const events = [
  ev({ session: 'c1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'write a poem', agent: 'claude', folder: SCRATCH }),
  ev({ session: 'c1', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
  ev({ session: 'c1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: `See [the poem](${SCRATCH}/poem.md)`, stop_reason: 'end_turn' }),
  ev({ session: 'c1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
];

afterEach(() => vi.unstubAllGlobals());

async function open(row: Partial<SessionSummary>) {
  const getWorkspaceChanges = vi.fn(async () => ({ files: [], count: 0, unapplied: true }) as never);
  const base = liveReplay(events);
  const rows = async () => (await base.source.getSessions()).map((s) => ({ ...s, ...row }));
  const lr = liveReplay(events, {
    getSessions: rows,
    getWorkspaceChanges,
    applyWorkspace: vi.fn(),
    discardWorkspace: vi.fn(),
    updateWorkspace: vi.fn(),
    getTurnDiff: vi.fn(async () => ({ files: [] }) as never),
    listRunners: async () => [{ id: NEON, machine: NEON, name: 'neon', role: 'runner', online: true, labels: [] }] as unknown as RunnerInfo[],
  } as Partial<DataSource>);
  const subscribe = lr.source.subscribe!;
  lr.source.subscribe = (cb, onSnapshot, onUp) => subscribe(cb, () => void rows().then((l) => onSnapshot?.(l)), onUp);
  const r = await render(<App dataSource={lr.source} />);
  await until(() => !!r.container.querySelector('#convo .tb'), 'the conversation');
  return { r, c: r.container, getWorkspaceChanges };
}

describe('a session with no folder', () => {
  it('says so in the header and the right panel, and shows no scratch path', async () => {
    const { r, c, getWorkspaceChanges } = await open({ noFolder: true, folder: undefined, runner: NEON });
    const where = c.querySelector('#c-head .c-where')!;
    expect(where.textContent).toBe('No folder');
    await until(() => where.getAttribute('title') === 'Works in scratch files on neon', 'the machine by name');
    expect(c.querySelector('#sessions')!.textContent).not.toContain(SCRATCH);
    expect(c.querySelector('#convo')!.textContent).not.toContain(SCRATCH);
    // The turn's panel, then the session's.
    await click(c.querySelector('#convo .tb'));
    await flush();
    expect(c.querySelector('#d-head .fold b')!.textContent).toBe('No folder');
    expect([...c.querySelectorAll('#d-tabs .tab')].map((t) => t.textContent)).not.toContain('Changes');
    await click(c.querySelector('#p-head .crumb[data-level="session"]'));
    expect(c.querySelector('.sess-kvs')!.textContent).toMatch(/FolderNo folder$/);
    expect(c.querySelector('#right')!.textContent).not.toContain(SCRATCH);
    // Nothing to apply, so nothing is read of it or offered.
    expect(getWorkspaceChanges).not.toHaveBeenCalled();
    expect(c.textContent).not.toMatch(/undefined|Review changes/);
    r.unmount();
  });

  it('a session with a folder keeps its folder and its Changes tab', async () => {
    const { r, c } = await open({ folder: '/w/site', mode: 'direct', sandbox: false, workspace: 'ws_1' });
    expect(c.querySelector('#c-head .c-where')!.textContent).toBe('site');
    await click(c.querySelector('#convo .tb'));
    await flush();
    expect([...c.querySelectorAll('#d-tabs .tab')].map((t) => t.textContent)).toContain('Changes');
    r.unmount();
  });

  it('is told by the row: no workspace and no mode, and its folder is dropped', async () => {
    const rows = [
      { id: 'a', folder: SCRATCH, sandbox: false, runner: NEON },
      { id: 'b', folder: '/w', sandbox: false, mode: 'direct', workspace: 'ws_1' },
    ];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ store: 'st', seq: 1, sessions: rows, next_before: null })));
    const [a, b] = await new LiveDataSource({ baseUrl: 'http://svc' }).getSessions();
    expect([placeOf(a), a.folder, a.runner]).toEqual(['none', undefined, NEON]);
    expect([placeOf(b), b.folder]).toEqual(['direct', '/w']);
  });

  it('an archive speaks of its scratch files, never of a copy', () => {
    expect(archiveLine('none')).toBe('It leaves the list, and its scratch files are lost, unless another open session shares them. To bring it back, unarchive it.');
    const facts = archiveFacts([
      ev({ id: 'e1', session: 'c1', kind: 'session.archived', archived: true, archive_why: 'person' }),
      ev({ session: 'c1', kind: 'files.removed', machine: NEON, removed: { event: 'e1', home: true, scratch: true, scratch_bytes: 2000 } }),
    ])!;
    expect(removedWords(facts.machines[0])).toBe('removed its home and its scratch files (2 KB)');
  });

  it('a refused message there is not blamed on the agent’s mode', () => {
    const copy = { id: 'a', mode: 'copy' } as unknown as SavedAgent;
    expect(modeRefused({ status: 409 }, 'direct', copy)).toBe(true);
    expect(modeRefused({ status: 409 }, 'none', copy)).toBe(false);
    expect(sessionWhere('none', undefined)!.tip).toBe('Works in scratch files');
  });
});
