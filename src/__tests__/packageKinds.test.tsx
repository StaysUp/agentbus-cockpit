// @vitest-environment jsdom
// Packages shows every kind that can be added, and Library, Tools every tool
// the service serves, in the whole cockpit over a stand-in service that answers
// in the real one's shape and words (0.7.6).
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Cockpit } from '../Cockpit';
import { NARROWS } from '../data/apiKeys';
import { PANELS } from '../page';
import { formatWhen } from '../utils/format';
import { click, flushTurns, render, unmountAll } from './helpers';


const ADDED = '2026-12-28T06:40:11Z';
const EXISTS = 'a tool of that name already exists; remove it first';
const GONE = 'this package is not served any more';

const fact = (kind: string, name: string, title: string, summary: string, needs?: object) => ({ kind, package: name, title, summary, version: 1, source: 'builtin', ...(needs ? { needs } : {}) });
const PACKAGES = [
  fact('agent', 'builder', 'Builder', 'Builds one scoped piece of work.', {}),
  fact('integration', 'github', 'GitHub', 'Read repositories, issues and CI.', {}),
  // A tool's facts carry no needs.
  fact('tool', 'ask_agent', 'Ask an agent', 'Ask a saved AgentBus agent to do work.'),
  fact('tool', 'run_automation', 'Run an automation', 'Start an automation by name.'),
  fact('tool', 'run_command', 'Run a long command', 'Hand a long shell command to AgentBus.'),
  fact('automation', 'daily_prs_issues', 'Daily PRs and issues', 'Goes over open pull requests.', {}),
  fact('automation', 'gap_scan', 'Daily gap scan', 'Finds what your agents had to work around.', {}),
  fact('policy', 'read_only', 'Read only', 'Reads, and nothing else.'),
];
const GAP_SCAN = {
  package: 'gap_scan',
  kind: 'automation',
  version: 1,
  title: 'Daily gap scan',
  description: 'Finds what your agents had to work around.\n\nThe whole text.',
  inputs: { type: 'object', properties: { owner: { type: 'string', description: 'The owner.' }, repo: { type: 'string' } }, required: ['owner', 'repo'] },
  on: { schedule: { cron: '0 6 * * *', timezone: 'UTC' }, call: {} },
  steps: [{ id: 'scan', uses: 'ask_agent', with: { agent: 'Scout', prompt: 'Scan.' } }],
};

const tool = (name: string, description: string, from?: string) => ({ name, description, where: 'control', inputs: { type: 'object', properties: {} }, run: { kind: 'api', method: 'POST', path: '/api/v0/turns' }, ...(from ? { from: { package: from, version: 1 } } : {}) });

function service() {
  const s = {
    // As the service lists them: the packages' tools, the older built-in ones,
    // an integration's, and the person's own.
    tools: [
      tool('ask_agent', 'Ask a saved AgentBus agent to do work.\n\nThe rest, for agents.', 'ask_agent'),
      tool('run_automation', 'Start an automation by name.', 'run_automation'),
      tool('run_command', 'Hand a long shell command to AgentBus.', 'run_command'),
      tool('start_agent', 'Start a saved AgentBus agent.'),
      tool('review_turn', 'Ask a saved AgentBus agent to review.'),
      tool('github_get_commit', 'Get details for a commit.'),
      tool('list_mine', 'Lists mine.'),
    ],
    automations: [] as object[],
    log: [] as { method: string; path: string; body?: Record<string, unknown> }[],
    fail: {} as Record<string, [number, string]>,
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.replace('/api/v0', '');
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    s.log.push({ method, path, body });
    const f = s.fail[`${method} ${path}`];
    if (f) return json(f[0], { error: f[1] });
    const kind = searchParams.get('kind');
    if (path === '/version') return json(200, { version: 'dev' });
    if (path === '/sessions') return json(200, { store: 'st', seq: 1, sessions: [] });
    if (path === '/turns') return json(200, { store: 'st', seq: 1, turns: [], next_before: null });
    if (path === '/events') return new Response(new ReadableStream(), { status: 200 });
    if (path === '/agents') return json(200, { agents: [] });
    if (path === '/integrations') return json(200, { integrations: [] });
    if (path === '/packages') return json(200, { packages: PACKAGES.filter((p) => !kind || p.kind === kind) });
    if (path === '/packages/automation/gap_scan') return json(200, GAP_SCAN);
    if (path === '/packages/tool/ask_agent') return json(200, { kind: 'tool', package: 'ask_agent', version: 1, description: 'The whole text for agents.' });
    if (path === '/tools' && method === 'GET') return json(200, { tools: s.tools.map(({ name, description, where }) => ({ name, description, where })) });
    if (path === '/tools') {
      const name = body.from?.package ?? body.name;
      if (s.tools.some((t) => t.name === name)) return json(409, { error: EXISTS });
      const made = tool(name, `${name}.`, body.from?.package);
      s.tools.push(made);
      return json(201, made);
    }
    const one = s.tools.find((t) => path === `/tools/${t.name}`);
    if (one) return json(200, one);
    if (path === '/automations' && method === 'GET') return json(200, { automations: s.automations });
    if (path === '/automations') {
      if (!body.with?.owner) return json(200, { valid: false, field: 'with.owner', error: 'with: owner is required' });
      if (body.dry_run) return json(200, { valid: true, package: GAP_SCAN, agents: [], integrations: [] });
      s.automations.push({ name: 'gap_scan', version: 1, title: 'Daily gap scan', summary: '', on: GAP_SCAN.on, added: ADDED });
      return json(201, { id: 'am_1', added: ADDED, package: GAP_SCAN });
    }
    return json(404, { error: `no such API path: ${path}` });
  });
  return s;
}

const settle = async () => {
  for (let i = 0; i < 4; i++) await flushTurns();
};
async function open(at: string) {
  sessionStorage.setItem('agentbus.mode', 'live');
  sessionStorage.setItem('agentbus.address', 'http://stand-in');
  sessionStorage.setItem('agentbus.token', 'key');
  window.history.replaceState(null, '', at);
  const { container } = await render(<Cockpit />);
  await settle();
  return container;
}
const press = async (el: Element | null | undefined) => {
  await click(el);
  await settle();
};
const packages = (c: HTMLElement) => [...c.querySelectorAll('[data-package]')].map((x) => x.getAttribute('data-package'));
const pkg = (c: HTMLElement, key: string) => c.querySelector(`[data-package="${key}"]`)!;
const addOf = (c: HTMLElement, key: string) => pkg(c, key).querySelector<HTMLButtonElement>('.pkg-add');
const addedOf = (c: HTMLElement, key: string) => pkg(c, key).querySelector('.row-added')?.textContent;
const subs = (c: HTMLElement) => [...c.querySelectorAll('.pg-list .colbody .prow')].map((x) => [x.textContent, x.getAttribute('href')]);
const posts = (s: ReturnType<typeof service>) => s.log.filter((r) => r.method === 'POST').map((r) => [r.path, r.body]);
const pane = (c: HTMLElement) => c.querySelector('.info-panel');
const type = (name: string, value: string) =>
  act(async () => {
    const el = document.querySelector<HTMLInputElement>(`[role="dialog"] [name="${name}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = async () => {
  await act(async () => void document.querySelector('.auto-new')!.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await settle();
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('Packages, every kind', () => {
  it('has a sub-panel per kind in the order of Library, and each address opens its own', async () => {
    service();
    const labels = (panel: string) => PANELS.find((p) => p.label === panel)!.subs.map(([, label]) => label);
    expect(labels('Packages')).toEqual(labels('Library'));
    const all: [string, string, string[]][] = [
      ['Agents', '/packages', ['agent/builder']],
      ['Automations', '/packages#automations', ['automation/daily_prs_issues', 'automation/gap_scan']],
      ['Tools', '/packages#tools', ['tool/ask_agent', 'tool/run_automation', 'tool/run_command']],
      ['Integrations', '/packages#integrations', ['integration/github']],
    ];
    for (const [label, at, keys] of all) {
      const c = await open(at);
      expect(subs(c)).toEqual(all.map(([l, a]) => [l, a]));
      expect(c.querySelector('.pg-main h2')!.textContent).toBe(label);
      // A policy is of no kind shown here, on any of them, and is no error.
      expect(packages(c)).toEqual(keys);
      expect(c.querySelector('.pg-main .form-error')).toBeNull();
      unmountAll();
    }
  });

  it('a tool the service serves says Added alone; one that was removed is added again by its package', async () => {
    const s = service();
    s.tools = s.tools.filter((t) => t.name !== 'run_command');
    const c = await open('/packages#tools');
    expect(addedOf(c, 'tool/ask_agent')).toBe('Added');
    expect(addOf(c, 'tool/ask_agent')).toBeNull();
    await press(addOf(c, 'tool/run_command'));
    expect(posts(s)).toEqual([['/tools', { from: { package: 'run_command' } }]]);
    expect(addedOf(c, 'tool/run_command')).toBe('Added');
    expect(window.location.hash).toBe('#tools');
  });

  it("a tool refused shows the service's words on its row, and a click opens its text", async () => {
    const s = service();
    s.tools = [];
    s.fail['POST /tools'] = [409, EXISTS];
    const c = await open('/packages#tools');
    await press(addOf(c, 'tool/ask_agent'));
    expect(pkg(c, 'tool/ask_agent').querySelector('.form-error')!.textContent).toBe(EXISTS);
    await press(pkg(c, 'tool/ask_agent'));
    expect(pane(c)!.getAttribute('aria-label')).toBe('Ask an agent');
    expect(pane(c)!.textContent).toContain('The whole text for agents.');
  });

  it("an automation's Add opens the Automations page's form on that package, and the row then says when it was added", async () => {
    const s = service();
    const c = await open('/packages#automations');
    await press(addOf(c, 'automation/gap_scan'));
    // Nothing is sent before the person has filled it in.
    expect(posts(s)).toEqual([]);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('New automation');
    expect(document.querySelector('[role="dialog"] [name="from"]')!.textContent).toContain('Daily gap scan');
    expect(document.querySelector('[role="dialog"] [name="file"]')).toBeNull();
    // The service's refusal stands by its field.
    await submit();
    expect(document.querySelector('[role="dialog"] [role="alert"]')!.textContent).toBe('with: owner is required');
    await type('input-owner', 'StaysUp');
    await type('input-repo', 'agentbus');
    await submit();
    await submit();
    const what = { from: { package: 'gap_scan' }, with: { owner: 'StaysUp', repo: 'agentbus' } };
    expect(posts(s).slice(1)).toEqual([
      ['/automations', { ...what, dry_run: true }],
      ['/automations', what],
    ]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(window.location.pathname + window.location.hash).toBe('/packages#automations');
    expect(addedOf(c, 'automation/gap_scan')).toBe(`Added ${formatWhen(ADDED)}`);
    expect(addOf(c, 'automation/daily_prs_issues')).not.toBeNull();
  });

  it('a package that cannot be read says so in the form', async () => {
    const s = service();
    s.fail['GET /packages/automation/gap_scan'] = [404, GONE];
    const c = await open('/packages#automations');
    await press(addOf(c, 'automation/gap_scan'));
    expect(document.querySelector('[role="dialog"] [role="alert"]')!.textContent).toBe(GONE);
  });
});

describe('Library, Tools', () => {
  const row = (c: HTMLElement, name: string) => c.querySelector(`[data-app="${name}"]`)!;
  const says = (c: HTMLElement, name: string) => [row(c, name).querySelector('.row-name')!.textContent, row(c, name).querySelector('.row-line')?.textContent];

  it('lists every tool served; one from a package shows its title and short line', async () => {
    const s = service();
    const c = await open('/tools');
    expect(c.querySelector('.pg-main h2')!.textContent).toBe('Tools');
    expect([...c.querySelectorAll('[data-app]')].map((x) => x.getAttribute('data-app'))).toEqual(s.tools.map((t) => t.name));
    expect(says(c, 'ask_agent')).toEqual(['Ask an agent', 'Ask a saved AgentBus agent to do work.']);
    expect(says(c, 'start_agent')).toEqual(['start_agent', undefined]);
    expect(says(c, 'list_mine')).toEqual(['list_mine', undefined]);
    await press(row(c, 'ask_agent'));
    expect(pane(c)!.getAttribute('aria-label')).toBe('Ask an agent');
    expect(pane(c)!.textContent).toContain('ask_agent v1');
    expect(pane(c)!.textContent).toContain('The rest, for agents.');
  });

  it("a person's own tool with a package's name keeps its own name", async () => {
    const s = service();
    s.tools[0] = tool('ask_agent', 'Mine.');
    const c = await open('/tools');
    expect(says(c, 'ask_agent')).toEqual(['ask_agent', undefined]);
  });

  it('has its address at /tools, and an old bookmark of /apps still opens it', async () => {
    service();
    const c = await open('/apps');
    expect(c.querySelector('.pg-main h2')!.textContent).toBe('Tools');
    expect(subs(c)).toContainEqual(['Tools', '/tools']);
    expect(c.querySelectorAll('[data-app]')).toHaveLength(7);
  });

  it("never shows the service's word for a tool of several steps", async () => {
    const s = service();
    s.tools = [{ ...tool('list_mine', 'Lists mine.'), run: { kind: 'app' } as never }];
    const c = await open('/tools');
    await press(row(c, 'list_mine'));
    expect(pane(c)!.textContent).toContain('RunsNone.');
    expect(pane(c)!.textContent).not.toMatch(/\bapp\b|Runsapp/);
  });

  it('lists the tools by name when the catalog cannot be read', async () => {
    const s = service();
    s.fail['GET /packages'] = [500, 'the packages could not be read'];
    const c = await open('/tools');
    expect(says(c, 'ask_agent')).toEqual(['ask_agent', undefined]);
    expect(c.querySelectorAll('[data-app]')).toHaveLength(7);
  });

  it('never says program: the menu, the page, its form, its labels, and what a key may change', async () => {
    const s = service();
    const c = await open('/tools');
    expect(subs(c)).toContainEqual(['Tools', '/tools']);
    await press(c.querySelector('.apps-add'));
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('New tool');
    expect(document.querySelector('[role="dialog"] textarea')!.getAttribute('aria-label')).toBe('Tool definition');
    expect(document.body.innerHTML).not.toMatch(/program/i);
    unmountAll();
    s.tools = [];
    expect((await open('/tools')).querySelector('.pg-main .empty')!.textContent).toBe('No tools.');
    expect(NARROWS.map((n) => n.what).join()).not.toMatch(/program/i);
  });
});
