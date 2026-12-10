// @vitest-environment jsdom
// What looked unclear in demo B (0.6.15, 12-10), one rule each:
// 1. an agent's card shows its mode as one shield icon, mode and role on hover,
//    and its name takes the row up to the icon;
// 2. the map names the agent, never ids or API paths; Waiting on keeps its
//    title and names the agent on the kind pill's hover;
// 3. a root is always its own line on the map, never "1 finished";
// 4. the map shows each root's whole-tree cost and the page's total;
// 5. the Sessions title never shrinks;
// 6. while a turn runs, Stop and Send are two buttons, Send last.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentsColumn } from '../components/AgentsColumn';
import { ConvoColumn } from '../components/ConvoColumn';
import { MapPage } from '../components/MapPage';
import { ApiTurn } from '../data/jobs';
import { askedText, nodeTitle, runningAsks, treeCost, workTree } from '../data/tree';
import { createEmptyUsage } from '../data/turns';
import { SavedAgent, SessionDetail, SessionSummary, Turn } from '../types';
import { render, unmountAll } from './helpers';

afterEach(() => {
  unmountAll();
  window.history.replaceState(null, '', '/');
});

const AGENTS: SavedAgent[] = [
  { id: 'a_cto', name: 'CTO', harness: 'claude', access: 'subscription', mode: 'direct', description: 'Plans the work and asks the others' },
  { id: 'a_b', name: 'Builder', harness: 'claude', access: 'subscription', model: 'opus', mode: 'copy', description: 'Writes the code' },
  { id: 'a_r', name: 'Reviewer', harness: 'codex', access: 'subscription', mode: 'sandbox' },
  { id: 'a_old', name: 'Old', harness: 'claude', access: 'subscription' },
];

const REVIEW_ASK =
  'Review a change another agent made in turn t_4f2a9c1e8b7d6a50. Read the turn at GET /api/v0/turns/t_4f2a9c1e8b7d6a50/diff and say what is wrong';

function row(id: string, fields: Partial<SessionSummary> & { agent_id?: string } = {}): SessionSummary {
  return { id, title: `title ${id}`, agent: 'claude', client: 'claude', turns: 1, started: `2026-12-10T10:00:0${id.length}Z`, usage: createEmptyUsage(), ...fields } as unknown as SessionSummary;
}
const asked = (by: string) => ({ origin: { kind: 'asked' as const, session: by, turn: `${by}-T` } });

describe('1. the Agents column: mode as a shield icon, mode and role on hover', () => {
  it('each card has one mode icon from one shield family, named by its mode, hover "mode · role", no text', async () => {
    const r = await render(<AgentsColumn agents={AGENTS} selectedAgentId={null} onSelectAgent={() => {}} />);
    const card = (id: string) => r.container.querySelector(`[data-agent="${id}"]`)!;
    const icon = (id: string) => card(id).querySelector('.mode-ic');
    expect(icon('a_cto')!.getAttribute('data-mode')).toBe('direct');
    expect(icon('a_cto')!.getAttribute('aria-label')).toBe('Direct');
    expect(icon('a_cto')!.getAttribute('title')).toBe('Direct · Plans the work and asks the others');
    expect(icon('a_b')!.getAttribute('aria-label')).toBe('Copy');
    expect(icon('a_b')!.getAttribute('title')).toBe('Copy · Writes the code');
    // No role: the hover says the mode.
    expect(icon('a_r')!.getAttribute('aria-label')).toBe('Sandbox');
    expect(icon('a_r')!.getAttribute('title')).toBe('Sandbox');
    // An image to a screen reader, named by its mode.
    expect(icon('a_b')!.getAttribute('role')).toBe('img');
    expect(icon('a_r')!.getAttribute('role')).toBe('img');
    // One shield family: Direct struck through, Copy a shield, Sandbox a shield with a lock.
    expect(icon('a_cto')!.querySelector('svg')!.getAttribute('class')).toContain('lucide-shield-off');
    expect(icon('a_b')!.querySelector('svg')!.getAttribute('class')).toMatch(/lucide-shield(\s|$)/);
    expect(icon('a_r')!.querySelector('svg')!.getAttribute('class')).toContain('lucide-shield-lock');
    // A service that keeps no mode: no icon.
    expect(icon('a_old')).toBeNull();
    // No text on the card for the role or the mode.
    expect(card('a_b').textContent).not.toContain('Writes the code');
    expect(card('a_b').textContent).not.toMatch(/Copy|Direct|Sandbox/);
  });

  it('the name is its own item before the icon, so it can be cut alone', async () => {
    const r = await render(<AgentsColumn agents={AGENTS} selectedAgentId="a_b" onSelectAgent={() => {}} />);
    const b = r.container.querySelector('[data-agent="a_b"] .ag-t > b')!;
    expect([...b.children].map((c) => c.className)).toEqual(['ag-name', 's-icons']);
    expect(b.querySelector('.ag-name')!.textContent).toBe('Builder');
  });
});

describe('2. the map names the agent; Waiting on names it on the kind pill', () => {
  const sessions = [
    row('cto', { agent_id: 'a_cto' } as Partial<SessionSummary>),
    row('rev', { ...asked('cto'), title: REVIEW_ASK, agent: 'codex', agent_id: 'a_r' } as Partial<SessionSummary>),
    row('bld', { ...asked('cto'), title: 'Add the orders page', agent_id: 'a_b' } as Partial<SessionSummary>),
  ];
  const turns = [
    { id: 'R1', session: 'rev', number: 1, agent: 'codex', folder: '/w', state: 'working' },
    { id: 'B1', session: 'bld', number: 1, agent: 'claude', folder: '/w', state: 'working' },
  ] as ApiTurn[];
  const tree = workTree(sessions, (s) => turns.filter((t) => t.session === s));

  it('cuts what it was asked where the first turn id or API path starts', () => {
    expect(askedText(REVIEW_ASK)).toBe('Review a change another agent made…');
    expect(askedText('t_4f2a9c1e8b7d6a50 GET /api/v0/turns check it')).toBe('check it');
    expect(askedText('Add the orders page')).toBe('Add the orders page');
    expect(nodeTitle(sessions[1], AGENTS)).toEqual({ name: 'Reviewer', what: 'Review a change another agent made…', whole: REVIEW_ASK });
  });

  it('a session with no title reads "Untitled session", never an empty title', async () => {
    for (const r of [row('s_abcdef', { title: '' }), row('x', { title: 'GET /api/v0/turns/t_4f2a9c1e8b7d6a50' })]) {
      const t = nodeTitle(r, AGENTS);
      expect(t.what).toBe('Untitled session');
      expect(t.name).toBeUndefined();
    }
    // With its agent named, the name is the title.
    expect(nodeTitle(row('y', { title: '', agent_id: 'a_b' } as Partial<SessionSummary>), AGENTS)).toMatchObject({ name: 'Builder', what: '' });
    const m = await render(<MapPage tree={workTree([row('s_abcdef', { title: '' })])} onOpen={() => {}} onClose={() => {}} />);
    expect(m.container.querySelector('.map-node[data-session="s_abcdef"] .map-title')!.textContent).toBe('Untitled session');
  });

  it('a Waiting on row keeps its title, state, time and Stop; the kind pill names the agent on hover', async () => {
    const s = { id: 'cto', title: 'cto', agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage() } as unknown as SessionDetail;
    const r = await render(<ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} waits={runningAsks(tree, 'cto')} agents={AGENTS} onStopAsked={async () => 'stopping' as const} />);
    const at = (id: string) => r.container.querySelector(`.waiting-on [data-session="${id}"]`)!;
    expect([...at('bld').children].map((c) => c.className)).toEqual(['live run', 'chip kind-pill', 'wait-title', 'wait-state run', 'wait-stop-slot']);
    expect(at('bld').querySelector('.wait-title')!.textContent).toBe('Add the orders page');
    expect(at('rev').querySelector('.wait-title')!.getAttribute('title')).toBe(REVIEW_ASK);
    expect(at('rev').querySelector('.wait-title')!.textContent).not.toContain('Reviewer');
    expect(at('rev').querySelector('.kind-pill')!.textContent).toBe('agent');
    expect(at('rev').querySelector('.kind-pill')!.getAttribute('title')).toBe('Reviewer');
    expect(at('bld').querySelector('.kind-pill')!.getAttribute('title')).toBe('Builder');
  });

  it('a map node reads the agent’s name first, never an id or a path', async () => {
    const r = await render(<MapPage tree={tree} agents={AGENTS} onOpen={() => {}} onClose={() => {}} />);
    const t = r.container.querySelector('.map-node[data-session="rev"] > .map-line .map-title')!;
    expect(t.textContent!.startsWith('Reviewer')).toBe(true);
    expect(t.textContent).not.toMatch(/t_4f2a|\/api\//);
    expect(t.getAttribute('title')).toBe(REVIEW_ASK);
    expect(r.container.querySelector('.map-node[data-session="cto"] > .map-line .map-title')!.textContent!.startsWith('CTO')).toBe(true);
  });
});

describe('3. a root is always its own line on the map', () => {
  it('a new idle session is its own line, not "1 finished"', async () => {
    const r = await render(<MapPage tree={workTree([row('new', { state: 'completed' })])} onOpen={() => {}} onClose={() => {}} />);
    expect(r.container.querySelector('.map-node[data-session="new"]')).not.toBeNull();
    expect(r.container.textContent).not.toContain('finished');
  });

  it('a finished tree shows its root; the finished asks under it fold to one count', async () => {
    const t = workTree([row('p', { state: 'completed' }), row('a', { ...asked('p'), state: 'completed' }), row('b', { ...asked('p'), state: 'completed' })]);
    const r = await render(<MapPage tree={t} onOpen={() => {}} onClose={() => {}} />);
    expect([...r.container.querySelectorAll('.map-node')].map((n) => n.getAttribute('data-session'))).toEqual(['p']);
    expect([...r.container.querySelectorAll('.map-more')].map((b) => b.textContent)).toEqual(['2 finished']);
  });
});

describe('4. the map’s costs', () => {
  const rows = [
    row('p', { cost_usd: 7.34, cost_complete: true }),
    row('a', { ...asked('p'), cost_usd: 5, cost_complete: true }),
    row('b', { ...asked('a'), cost_usd: 3.87, cost_complete: true }),
    row('q', { cost_usd: 1, cost_complete: true }),
  ];

  it('one helper sums a tree, and says when a part is not known', () => {
    const t = workTree(rows);
    expect(treeCost(t.node('p')!).usd).toBeCloseTo(16.21);
    expect(treeCost(t.node('p')!).complete).toBe(true);
    expect(treeCost(t.roots).usd).toBeCloseTo(17.21);
    const part = workTree([row('p', { cost_usd: 2, cost_complete: true }), row('a', { ...asked('p') })]);
    expect(treeCost(part.roots)).toEqual({ usd: 2, complete: false });
  });

  it('a root shows its whole tree beside its own cost, and the header the total of the page', async () => {
    const r = await render(<MapPage tree={workTree(rows)} onOpen={() => {}} onClose={() => {}} />);
    const line = r.container.querySelector('.map-node[data-session="p"] > .map-line')!;
    expect(line.querySelector('.map-cost')!.textContent).toBe('$7.34');
    expect(line.querySelector('.map-tree-cost')!.textContent).toBe('$16.21 in all');
    // A root with no asks shows only its own.
    expect(r.container.querySelector('.map-node[data-session="q"] > .map-line .map-tree-cost')).toBeNull();
    // A node below a root shows only its own.
    expect(r.container.querySelector('.map-node[data-session="a"] > .map-line .map-tree-cost')).toBeNull();
    expect(r.container.querySelector('.colhead .map-total')!.textContent).toBe('$17.21');
  });
});

// 5, the Sessions header, is in demoBCss.test.ts: it reads the CSS.

describe('6. Stop and Send while a turn runs', () => {
  const turn = (n: number, fields: Partial<Turn> = {}) =>
    ({ id: `T${n}`, turnNumber: n, sessionId: 's', startedAt: '2026-12-10T10:00:00Z', prompt: `p ${n}`, state: 'completed', agent: 'claude', agentId: 'claude', usage: createEmptyUsage(), ...fields }) as Turn;
  const session = { id: 's', title: 's', agent: 'claude', turns: 2, turnsList: [turn(1), turn(2, { state: 'working' })], usage: createEmptyUsage(), resumable: true } as unknown as SessionDetail;
  const buttons = (c: HTMLElement) => [...c.querySelectorAll('#c-reply .box-row button')] as HTMLButtonElement[];

  it('are two buttons, Send last, whether the box is empty or not, so Send never turns into Stop', async () => {
    const r = await render(
      <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} onSend={async () => undefined} onStop={async () => {}} steers />
    );
    // Empty box, as right after a steer was sent: Stop, then Send (disabled).
    let b = buttons(r.container);
    expect(b.map((x) => x.textContent)).toEqual(['Stop', 'Send']);
    expect(b[1].type).toBe('submit');
    expect(b[1].disabled).toBe(true);
    // Typing changes nothing about where they are.
    const box = r.container.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'also check the tests');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    b = buttons(r.container);
    expect(b.map((x) => x.textContent)).toEqual(['Stop', 'Send']);
    expect(b[1].disabled).toBe(false);
  });
});
