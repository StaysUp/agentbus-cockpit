// @vitest-environment jsdom
// Where a turn runs (#291, #292, #293): the machine on the turn's details, in
// both lists of Machines, Turns, and on the map's lines.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { MapPage } from '../components/MapPage';
import { RightPanel } from '../components/RightPanel';
import { ApiTurn, TurnsClient } from '../data/jobs';
import { LiveDataSource } from '../data/LiveDataSource';
import { machineName, manyMachines } from '../data/machines';
import { workTree } from '../data/tree';
import { createEmptyUsage } from '../data/turns';
import { RunnerInfo, SessionSummary, Turn } from '../types';
import { flushTurns, MachinesView, render, Rendered, unmountAll, until } from './helpers';

const BASE = 'http://svc.test';
const MAC = 'con_0123456789abcdef';
const BOX = 'con_fedcba9876543210';
const GONE = 'con_00112233aabbccdd';

const machine = (id: string, name: string, over: Partial<RunnerInfo> = {}): RunnerInfo => ({
  id,
  machine: id,
  name,
  role: 'runner',
  online: true,
  last_seen: '2026-12-27T10:00:00Z',
  labels: [],
  harnesses: [],
  ...over,
});
const TWO = [machine(MAC, 'mac'), machine(BOX, 'box')];

const turn = (id: string, session: string, over: Partial<ApiTurn> = {}): ApiTurn => ({
  id,
  session,
  number: 1,
  agent: 'claude',
  folder: '/w/shop',
  state: 'working',
  asked: '2026-12-27T10:00:00Z',
  ...(over.state === 'submitted' ? {} : { started: '2026-12-27T10:00:01Z' }),
  ...over,
});

const row = (id: string, over: Partial<SessionSummary> = {}): SessionSummary =>
  ({ id, title: `title ${id}`, agent: 'claude', client: '', turns: 1, started: '2026-12-27T10:00:00Z', last: '2026-12-27T10:00:00Z', open: false, usage: createEmptyUsage(), ...over }) as SessionSummary;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a machine’s name', () => {
  it('is its name in the list; one not listed, or with no list to read, keeps its whole id', () => {
    expect(machineName(BOX, TWO)).toBe('box');
    expect(machineName(GONE, TWO)).toBe(GONE);
    for (const none of [undefined, null]) expect(machineName(BOX, none)).toBe(BOX);
  });

  it('there are many when two are listed or named, one that was removed too', () => {
    const none = new Set<string>();
    expect(manyMachines(TWO, none)).toBe(true);
    expect(manyMachines([TWO[0]], new Set([MAC]))).toBe(false);
    expect(manyMachines([TWO[0]], new Set([MAC, GONE]))).toBe(true);
    expect(manyMachines([], new Set([MAC, BOX]))).toBe(true);
    expect(manyMachines(undefined, new Set([MAC, BOX]))).toBe(true);
    expect(manyMachines(undefined, new Set([MAC]))).toBe(false);
  });
});

describe('the turn’s details', () => {
  const details = async (id?: string) => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ store: 's', seq: 1, turns: [turn('t_1', 's1', { machine: id })], next_before: null })));
    const [t] = (await new LiveDataSource({ baseUrl: BASE, token: 't' }).getTurns('s1')).turns as Turn[];
    const r = await render(<RightPanel turn={t} totalTurns={1} machineName={(m) => machineName(m, TWO)} />);
    return [...r.container.querySelectorAll('#d-head .strip div:has(> span)')].map((d) => [d.querySelector('span')!.textContent, d.querySelector('b')!.textContent]);
  };

  it('say the machine after the folder', async () => {
    const line = await details(BOX);
    expect(line.map(([k]) => k)).toEqual(['Cost', 'Tokens', 'Time', 'Turn', 'Folder', 'Machine']);
    expect(line.at(-1)).toEqual(['Machine', 'box']);
  });

  it('leave it out when it is not known', async () => {
    expect((await details()).map(([k]) => k)).toEqual(['Cost', 'Tokens', 'Time', 'Turn', 'Folder']);
  });

  it('say the whole id of a machine that was removed', async () => {
    expect((await details(GONE)).at(-1)).toEqual(['Machine', GONE]);
  });
});

describe('Machines, Turns', () => {
  const cells = async (turns: ApiTurn[]) => {
    const r = await render(<MachinesView runners={TWO} error={null} queue={{ turns, error: null }} />);
    const heads = [...r.container.querySelectorAll('table.rn-queue')].map((t) => [...t.querySelectorAll('th')].map((h) => h.textContent));
    return { heads, at: (id: string) => r.container.querySelector(`[data-turn="${id}"] .rn-where`)!.textContent };
  };

  it('both lists have a Machine column; a waiting turn that may go to any machine says so', async () => {
    const { heads, at } = await cells([
      turn('q1', 'a', { state: 'submitted', machine: MAC }),
      turn('q2', 'b', { state: 'submitted' }),
      turn('w1', 'c', { machine: BOX }),
      turn('w2', 'd', { machine: GONE }),
      turn('w3', 'e'),
    ]);
    expect(heads).toEqual([
      ['Turn', 'Machine', 'Why it waits', 'Asked'],
      ['Turn', 'Machine', 'Started'],
    ]);
    expect(['q1', 'q2', 'w1', 'w2', 'w3'].map(at)).toEqual(['mac', 'not decided yet', 'box', GONE, '—']);
  });

  it('the first turn ever, waiting, says so too', async () => {
    expect((await cells([turn('q1', 'a', { state: 'submitted' })])).at('q1')).toBe('not decided yet');
  });
});

describe('the map', () => {
  const TURNS = [
    turn('p1', 'p', { state: 'completed', machine: MAC }),
    turn('w1', 'w', { state: 'completed', machine: MAC }),
    turn('w2', 'w', { number: 2, machine: BOX }),
    turn('q1', 'q', { state: 'completed', machine: MAC }),
    turn('q2', 'q', { number: 2, state: 'submitted' }),
  ];
  const tree = workTree(['p', 'w', 'q', 'old'].map((id) => row(id)).concat(row('scratch', { noFolder: true, runner: GONE })), (s) => TURNS.filter((t) => t.session === s));

  it('takes a session’s machine from the turn it is at, else from its last; a next turn not yet decided has none', () => {
    expect(['p', 'w', 'q', 'old', 'scratch'].map((id) => tree.node(id)!.machine)).toEqual([MAC, BOX, undefined, undefined, GONE]);
    expect([...tree.machines]).toEqual([MAC, BOX, GONE]);
  });

  it('shows it on the line, a removed one by its whole id, and nothing where it is not known', async () => {
    const r = await render(<MapPage tree={tree} machineName={(m) => machineName(m, TWO)} onOpen={() => {}} onClose={() => {}} />);
    const at = (id: string) => r.container.querySelector(`[data-session="${id}"] > .map-line .map-machine`)?.textContent;
    expect(['p', 'w', 'q', 'old', 'scratch'].map(at)).toEqual(['mac', 'box', undefined, undefined, GONE]);
  });
});

// The whole cockpit on a fake service.
describe('in the cockpit', () => {
  const open = async (path: string, runners: RunnerInfo[] | 'refused', second = BOX): Promise<{ r: Rendered; reads: string[] }> => {
    const turns = [turn('t_1', 's1', { machine: MAC }), turn('t_2', 's2', { machine: second })];
    const reads: string[] = [];
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    vi.stubGlobal('fetch', async (input: string) => {
      const u = new URL(input);
      const p = u.pathname.replace('/api/v0', '');
      reads.push(p);
      if (p === '/sessions') return json({ store: 's', seq: 1, sessions: ['s1', 's2'].map((id) => row(id, { state: 'working' } as Partial<SessionSummary>)), next_before: null });
      if (p === '/turns') {
        const of = u.searchParams.get('session');
        return json({ store: 's', seq: 1, turns: turns.filter((t) => !of || t.session === of), next_before: null });
      }
      if (p === '/runners') return runners === 'refused' ? json({ error: 'this key may not read machines' }, 403) : json({ runners, pending: [] });
      if (p === '/ons') return json({ ons: [] });
      if (p === '/agents') return json({ agents: [] });
      return json({ error: 'not found' }, 404);
    });
    window.history.replaceState(null, '', path);
    const r = await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 't' })} queue={new TurnsClient(BASE, 't')} />);
    return { r, reads };
  };
  const onMap = (r: Rendered) => [...r.container.querySelectorAll('.map-machine')].map((m) => m.textContent).sort();
  const mapped = (r: Rendered, reads: string[]) => until(() => reads.includes('/runners') && r.container.querySelectorAll('.map-line[data-state="working"] .map-time').length === 2, 'the map');

  it('the map says each session’s machine when there are several', async () => {
    const { r } = await open('/map', TWO);
    await until(() => onMap(r).length === 2, 'the machines on the map');
    expect(onMap(r)).toEqual(['box', 'mac']);
  });

  it('with one machine the map says none', async () => {
    const { r, reads } = await open('/map', [TWO[0]], MAC);
    await mapped(r, reads);
    await flushTurns();
    expect(onMap(r)).toEqual([]);
  });

  it('with one machine left, the map still tells it from the one that was removed', async () => {
    const { r } = await open('/map', [TWO[0]], GONE);
    await until(() => onMap(r).length === 2, 'the machines on the map');
    expect(onMap(r).sort()).toEqual([GONE, 'mac'].sort());
  });

  it('a key that may not read the machines sees their whole ids', async () => {
    const { r } = await open('/map', 'refused');
    await until(() => onMap(r).length === 2, 'the ids on the map');
    expect(onMap(r)).toEqual([MAC, BOX]);
  });

  it.each(['/machines#turns', '/machines#queue'])('%s opens Turns', async (path) => {
    const { r } = await open(path, TWO);
    await until(() => r.container.querySelector('[data-turn="t_2"] .rn-where')?.textContent === 'box', 'the running turns');
    expect(r.container.querySelector('.pg-main .colhead-title')!.textContent).toBe('Turns');
    expect(r.container.querySelector('.pg-list [data-part="turns"]')!.textContent).toBe('Turns');
    expect(r.container.textContent).not.toContain('Queue');
  });
});
