// @vitest-environment jsdom
// A session started with no folder (0.7.5): every place that shows a session's
// folder says "Scratch folder", as New session does, never its scratch path, and nothing that needs a
// folder or a copy is offered.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { archiveLine, sessionWhere } from '../components/ConvoColumn';
import { archiveFacts, removedWords } from '../data/lifecycle';
import { LiveDataSource } from '../data/LiveDataSource';
import { DataSource, placeOf, RunnerInfo, SessionSummary } from '../types';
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
  const base = liveReplay(events);
  const rows = async () => (await base.source.getSessions()).map((s) => ({ ...s, ...row }));
  const lr = liveReplay(events, {
    getSessions: rows,
    listRunners: async () => [{ id: NEON, machine: NEON, name: 'neon', role: 'runner', online: true, labels: [] }] as unknown as RunnerInfo[],
  } as Partial<DataSource>);
  const subscribe = lr.source.subscribe!;
  lr.source.subscribe = (cb, onSnapshot, onUp) => subscribe(cb, () => void rows().then((l) => onSnapshot?.(l)), onUp);
  const r = await render(<App dataSource={lr.source} />);
  await until(() => !!r.container.querySelector('#convo .tb'), 'the conversation');
  return { r, c: r.container };
}

describe('a session with no folder', () => {
  it('says so in the header and the right panel, and shows no scratch path', async () => {
    const { r, c } = await open({ noFolder: true, folder: undefined, runner: NEON });
    const where = c.querySelector('#c-head .c-where')!;
    expect(where.textContent).toBe('Scratch folder');
    await until(() => where.getAttribute('title') === 'Works in a scratch folder on neon', 'the machine by name');
    expect(c.querySelector('#sessions')!.textContent).not.toContain(SCRATCH);
    expect(c.querySelector('#convo')!.textContent).not.toContain(SCRATCH);
    // The turn's panel, then the session's.
    await click(c.querySelector('#convo .tb'));
    await flush();
    expect(c.querySelector('#d-head .fold b')!.textContent).toBe('Scratch folder');
    await click(c.querySelector('#p-head .crumb[data-level="session"]'));
    expect(c.querySelector('.sess-kvs')!.textContent).toMatch(/FolderScratch folder$/);
    expect(c.querySelector('#right')!.textContent).not.toContain(SCRATCH);
    expect(c.textContent).not.toMatch(/undefined/);
    r.unmount();
  });

  it('a session with a folder keeps its folder', async () => {
    const { r, c } = await open({ folder: '/w/site', mode: 'direct', workspace: 'ws_1' });
    expect(c.querySelector('#c-head .c-where')!.textContent).toBe('site');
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

  it('an archive says that its temporary folder is cleaned up', () => {
    expect(archiveLine('none')).toBe(
      'Archiving hides this session. Its history stays, and you can unarchive it later. Temporary folders AgentBus made for it are cleaned up, so push any work you want to keep. Your own folders are never touched.'
    );
    const facts = archiveFacts([
      ev({ id: 'e1', session: 'c1', kind: 'session.archived', archived: true, archive_why: 'person' }),
      ev({ session: 'c1', kind: 'files.removed', machine: NEON, removed: { event: 'e1', home: true, scratch: true, scratch_bytes: 2000 } }),
    ])!;
    expect(removedWords(facts.machines[0])).toBe('removed its home and its scratch files (2 KB)');
  });

  it('says on hover that it works in a scratch folder', () => {
    expect(sessionWhere('none', undefined)!.tip).toBe('Works in a scratch folder');
  });
});
