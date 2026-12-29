// @vitest-environment jsdom
// The Automations page in the whole cockpit, over a stand-in service that
// answers in the real one's shape and words (0.7.6): what is set up and when it
// starts next, how the last run went, what runs now and how it is stopped, and
// what it may do. Then each action, each refusal, and a key that may not.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Cockpit } from '../Cockpit';
import { AutomationsPage } from '../components/AutomationsPage';
import { type AutomationsApi, cronWords, endedStarts, endedWords, hasAutomations, inputsOfFile, inputValues, skipWords, startsWords, stepWords, waitWords } from '../data/automations';
import { type ListFeed, SETTLE_MS } from '../data/listEvents';
import { formatWhen } from '../utils/format';
import { click, flush, flushTurns, render, unmountAll } from './helpers';

const KINDS = ['turn.asked', 'on.registered', 'on.removed', 'runner.enrolled', 'runner.gone', 'runner.reported', 'runner.removed'];
const OPENAPI = {
  paths: {
    '/api/v0/automations': { get: {}, post: {} },
    '/api/v0/automations/{id}': { get: {}, delete: {} },
    '/api/v0/automations/runs/{id}': { get: {} },
    '/api/v0/keys/{id}': { patch: {} },
    '/api/v0/keys/{id}/made': { get: {} },
    '/api/v0/keys/me': { get: {} },
  },
  components: { schemas: { EventFields: { properties: { kind: { anyOf: [{ enum: KINDS }] } } } } },
};
const KEY = 'key_00000000000000aa';
const R1 = 'ar_0000000000000001';
const R2 = 'ar_0000000000000002';
const R3 = 'ar_0000000000000003';
const DUE = '2026-12-28T06:00:00Z';
const FILE = `package: gap_scan
kind: automation
version: 1
title: Daily gap scan
inputs:
  type: object
  properties:
    session: {type: string, description: "The session the list goes to."}
    repo: {type: string, default: "StaysUp/agentbus"}
    days: {type: integer}
  required: [session]
on:
  schedule: {cron: "0 7 * * *", timezone: Europe/Belgrade}
  call: {}
steps:
  - {id: scan, uses: ask_agent, with: {agent: Scout, prompt: Scan}}
`;
const POLICY = 'your key does not allow this';

const gapScan = () => ({
  package: 'gap_scan',
  kind: 'automation',
  version: 1,
  title: 'Daily gap scan',
  description: "The Scout reads the day's record.\n\nThe Steward files issues.",
  inputs: { type: 'object', properties: { session: { type: 'string', description: 'The session the list goes to.' }, repo: { type: 'string', default: 'StaysUp/agentbus' }, days: { type: 'integer' } }, required: ['session'] },
  on: { schedule: { cron: '0 7 * * *', timezone: 'Europe/Belgrade' }, call: {} } as object | null,
  steps: [
    { id: 'scan', uses: 'ask_agent', with: { agent: 'Scout', prompt: 'Scan the record.\nReply in parts.' } },
    { id: 'open', uses: 'github/list_pull_requests', with: {}, needs: [] },
    { id: 'file', uses: 'ask_agent', with: { agent: 'Steward', prompt: 'Drafts for {inputs.repo}: {steps.scan.result}' }, needs: ['scan', 'open'] },
  ],
});
const watch = () => ({ ...gapScan(), package: 'after_writer', title: 'After the Writer', description: 'Checks each reply.', inputs: undefined, on: { event: { event: 'turn.completed', filter: { agent: 'Writer' } } }, steps: [{ id: 'check', uses: 'ask_agent', with: { agent: 'Reviewer', prompt: 'Check it.' } }] });

interface Run {
  id: string;
  automation: string;
  state: string;
  started: string;
  [k: string]: unknown;
}

function service() {
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  let seq = 10;
  const step = (id: string, state: string, more: object = {}) => ({ id, uses: 'ask_agent', state, ...more });
  const s = {
    openapi: OPENAPI as unknown,
    files: { after_writer: watch(), gap_scan: gapScan() } as Record<string, ReturnType<typeof gapScan> | ReturnType<typeof watch>>,
    // What starts each now, in the list and in its own answer.
    says: {
      gap_scan: { due: DUE, skipped: { due: '2026-12-26T06:00:00Z', reason: 'overlap', times: 2 } },
      after_writer: {},
    } as Record<string, { due?: string; skipped?: object; ended_starts?: object[] }>,
    runsHidden: false,
    runs: [
      { id: R2, automation: 'gap_scan', version: 1, state: 'failed', error: 'step scan failed: the agent Scout was removed', failed_step: 'scan', trigger: 'schedule', started: '2026-12-27T06:00:00Z', ended: '2026-12-27T06:00:12Z' },
      { id: R1, automation: 'gap_scan', version: 1, state: 'completed', trigger: 'call', started: '2026-12-26T06:00:00Z', ended: '2026-12-26T06:01:00Z' },
    ] as Run[],
    views: {
      [R2]: { trigger: 'schedule', due: '2026-12-27T06:00:00Z', key: KEY, steps: [step('scan', 'failed', { error: 'the agent Scout was removed' }), step('open', 'completed', { result: '[]' }), step('file', 'waiting')] },
      [R1]: { trigger: 'call', session: 's_caller', key: KEY, steps: [step('scan', 'completed', { session: 's_scan', turn: 't_1', result: 'Two gaps.' })], outputs: { result: 'Two issues filed.' } },
    } as Record<string, { steps: object[]; [k: string]: unknown }>,
    packages: [] as object[],
    plan: null as null | object,
    log: [] as { method: string; path: string; body?: Record<string, unknown> }[],
    fail: {} as Record<string, [number, object]>,
    hold: {} as Record<string, Promise<void>>,
    sessions: [] as object[],
    agents: [] as object[],
    turns: [] as object[],
    send: (kind: string, more: object = {}) => act(async () => streams.forEach((c) => c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ id: `e${++seq}`, seq, kind, time: '2026-12-27T09:00:00Z', session: '', ...more })}\n\n`)))),
  };
  const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.replace('/api/v0', '');
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    s.log.push({ method, path: path + (searchParams.size && path.startsWith('/automations') ? `?${searchParams}` : ''), body });
    await s.hold[`${method} ${path}`];
    const f = s.fail[`${method} ${path}`];
    if (f) return json(...f);
    if (path === '/openapi.json') return json(200, s.openapi);
    if (path === '/version') return json(200, { version: 'dev' });
    if (path === '/sessions') return json(200, { store: 'st', seq: 1, sessions: s.sessions });
    if (path === '/turns') return json(200, { store: 'st', seq: 1, turns: s.turns, next_before: null });
    if (path === '/events') return new Response(new ReadableStream({ start: (c) => void streams.push(c) }), { status: 200 });
    if (path === '/agents') return json(200, { agents: s.agents });
    if (path === '/ons') return json(200, { ons: [] });
    if (path === '/packages') return json(200, { packages: s.packages });
    if (path === '/packages/automation/gap_scan') return json(200, gapScan());
    if (path === '/keys/me') return json(200, { id: KEY, name: 'me', policy: {} });
    if (path === '/keys') return json(200, { keys: [{ id: KEY, name: 'ci', policy: { allow: [{ action: 'startTurn', on: 'Agent::"Scout"' }] } }] });
    if (path === '/automations' && method === 'GET')
      return json(200, { automations: Object.values(s.files).map((p) => ({ name: p.package, version: p.version, title: p.title, summary: p.description.split('\n')[0], on: p.on, added: '2026-12-25T07:00:00Z', ...s.says[p.package], ...(s.runsHidden ? { runs_hidden: true } : { last_run: s.runs.find((r) => r.automation === p.package) }) })) });
    if (path === '/automations' && body?.dry_run) return json(200, s.plan ?? { valid: true });
    if (path === '/automations') {
      s.files.gap_scan = gapScan();
      return json(201, { id: 'am_1', added: '2026-12-27T09:00:00Z', package: s.files.gap_scan });
    }
    if (path === '/automations/runs') {
      const name = searchParams.get('automation');
      if (s.runsHidden) return json(200, { runs: [], next_before: null, runs_hidden: true });
      const all = s.runs.filter((r) => r.automation === name);
      const page = all.slice(0, Number(searchParams.get('limit')));
      return json(200, { runs: page, next_before: page.length < all.length ? 5 : null });
    }
    const run = /^\/automations\/runs\/([^/]+)(\/stop)?$/.exec(path);
    if (run) {
      const r = s.runs.find((x) => x.id === run[1]);
      if (!r) return json(404, { error: 'no such run; GET /api/v0/automations/runs lists them' });
      if (!run[2]) return json(200, { ...r, ...s.views[r.id] });
      Object.assign(r, { state: 'canceled', error: 'the run was stopped', ended: '2026-12-27T09:00:05Z' });
      return json(200, { run: r.id, state: 'canceled' });
    }
    const one = /^\/automations\/([^/]+)(\/runs)?$/.exec(path);
    if (one) {
      const p = s.files[one[1]];
      if (!p) return json(404, { error: 'no such automation; GET /api/v0/automations lists them' });
      if (method === 'DELETE') {
        delete s.files[one[1]];
        return json(204);
      }
      if (one[2]) {
        s.runs.unshift({ id: R3, automation: one[1], state: 'working', trigger: 'call', started: '2026-12-27T09:00:00Z' });
        s.views[R3] = { trigger: 'call', steps: [step('scan', 'working', { session: 's_scan' }), step('file', 'waiting')] };
        return json(202, { run: R3 });
      }
      return json(200, { id: `am_${one[1]}`, digest: 'd', added: '2026-12-25T07:00:00Z', package: p, ...(one[1] === 'gap_scan' ? { with: { session: 's_caller' } } : {}), key: KEY, ...s.says[one[1]] });
    }
    return json(404, { error: `no such API path: ${path}` });
  });
  return s;
}

const settle = async () => {
  for (let i = 0; i < 3; i++) await flushTurns();
};
async function open(at = '/automations') {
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
const pass = async (ms: number) => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  await settle();
};
const heard = () => pass(SETTLE_MS);
const row = (c: HTMLElement, name = 'gap_scan') => c.querySelector(`[data-automation="${name}"]`)!;
const pick = (c: HTMLElement, name = 'gap_scan') => press(row(c, name).querySelector('.row-name'));
const pane = (c: HTMLElement) => c.querySelector('.info-panel');
const run = (c: HTMLElement, id: string) => c.querySelector(`[data-run="${id}"]`)!;
const openRun = (c: HTMLElement, id: string) => press(run(c, id).querySelector('.row-name'));
const cells = (el: Element) => [...el.querySelectorAll(':scope > .row-d')].map((x) => x.textContent);
const mark = (el: Element) => el.querySelector('.s-icons [data-state]');
const fact = (el: Element | null, name: string) => [...(el?.querySelectorAll('.kvs > span') ?? [])].find((x) => x.textContent === name)?.nextElementSibling;
const alertIn = (el: Element | null | undefined) => el?.querySelector('[role="alert"], .confirm-refused')?.textContent;
const writes = (s: ReturnType<typeof service>) => s.log.filter((r) => r.method !== 'GET');
const type = (el: Element | null, value: string) =>
  act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = async (c: HTMLElement) => {
  await act(async () => void c.querySelector('form.new-dialog')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await settle();
};
const atWork = (s: ReturnType<typeof service>) => {
  s.runs.unshift({ id: R3, automation: 'gap_scan', state: 'working', trigger: 'schedule', started: '2026-12-27T08:59:00Z' });
  s.views[R3] = { trigger: 'schedule', steps: [{ id: 'scan', uses: 'ask_agent', state: 'working' }, { id: 'file', uses: 'ask_agent', state: 'waiting' }] };
};

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-27T09:00:00Z') });
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('what is set up, and when each starts next', () => {
  it('lists each with what starts it in words and its next start, between Agents and Tools in the menu', async () => {
    service();
    const c = await open();
    expect([...c.querySelectorAll('.pg-list .colbody a')].map((a) => a.textContent).slice(0, 3)).toEqual(['Agents', 'Automations', 'Tools']);
    expect(row(c).querySelector('.row-name')!.textContent).toBe('Daily gap scan');
    expect(row(c).querySelector('.row-line')!.textContent).toBe('Every day at 07:00, Belgrade, or when called');
    expect(cells(row(c))[0]).toBe(formatWhen(DUE));
    expect(row(c, 'after_writer').querySelector('.row-line')!.textContent).toBe('When Writer finishes');
    expect(cells(row(c, 'after_writer'))[0]).toBe('—');
  });

  it('one says its description, next start, last skip with why, its steps, inputs and file', async () => {
    service();
    const c = await open();
    await pick(c);
    // The file shows as YAML once the page has loaded its writer.
    await act(async () => void (await import('yaml')));
    const p = pane(c)!;
    expect(p.querySelector('.info-text')!.textContent).toContain('The Steward files issues.');
    expect(fact(p, 'Next start')!.textContent).toBe(formatWhen(DUE));
    expect(fact(p, 'Last skipped')!.textContent).toBe(`${formatWhen('2026-12-26T06:00:00Z')}: its run before had not ended (2 times in a row)`);
    expect([...p.querySelectorAll('[aria-label="Steps"] [data-step]')].map((x) => [x.querySelector('.row-name')!.textContent, x.querySelector('.row-line')!.textContent, cells(x)[0]])).toEqual([
      ['scan', 'Asks Scout: Scan the record. Reply in parts.', 'At once'],
      ['open', 'Uses list_pull_requests of github', 'At once'],
      ['file', 'Asks Steward: Drafts for StaysUp/agentbus: [result of scan]', 'After scan and open'],
    ]);
    expect(fact(p, 'repo')!.textContent).toBe('StaysUp/agentbus');
    expect(fact(p, 'days')!.textContent).toBe('not given');
    const file = [...p.querySelectorAll('details')].find((d) => d.querySelector('summary')!.textContent === 'File')!;
    expect(file.open).toBe(false);
    expect(file.querySelector('pre')!.textContent).toContain('package: gap_scan');
  });

  it('says of a schedule with no time that this key may not read when, and nothing else', async () => {
    const s = service();
    s.says = {};
    const c = await open('/automations#gap_scan');
    expect(cells(row(c))[0]).toBe('Not known');
    expect(row(c).querySelector('[title="Your key may not read when."]')).not.toBeNull();
    expect(fact(pane(c), 'Next start')!.textContent).toBe('Not known: your key may not read when.');
    expect(fact(pane(c), 'No longer')).toBeUndefined();
    // An event has no time to know.
    await pick(c, 'after_writer');
    expect(cells(row(c, 'after_writer'))[0]).toBe('—');
    expect(fact(pane(c), 'Next start')).toBeUndefined();
  });

  it('says what no longer starts one, why, and what still does, in the list and in the pane', async () => {
    const at = '2026-12-26T10:00:00Z';
    const s = service();
    const c = await open();
    expect(mark(row(c, 'after_writer'))).toBeNull();
    s.says = { gap_scan: { ended_starts: [{ start: 'schedule', reason: 'withdrawn', ended: at }] }, after_writer: { ended_starts: [{ start: 'event', reason: 'withdrawn', ended: at }] } };
    await s.send('on.removed', { on: { automation: 'gap_scan', reason: 'withdrawn' } });
    await heard();
    const line = (name: string) => row(c, name).querySelector('.row-line')!.textContent;
    expect(line('gap_scan')).toBe('No longer starts every day at 07:00, Belgrade: that start was removed. Still starts when called.');
    expect(line('after_writer')).toBe('No longer starts when Writer finishes: that start was removed. Nothing starts it any more.');
    for (const name of ['gap_scan', 'after_writer']) {
      expect(mark(row(c, name))!.getAttribute('data-state')).toBe('needs');
      expect(mark(row(c, name))!.getAttribute('aria-label')).toBe(line(name));
      expect(cells(row(c, name))[0]).toBe('—');
    }
    // How its last run went stays in its column.
    expect(cells(row(c))[1]).toContain('failed');
    await pick(c);
    expect(fact(pane(c), 'Starts')!.textContent).toBe('When called');
    expect(fact(pane(c), 'No longer')!.textContent).toBe(`Every day at 07:00, Belgrade: that start was removed, ${formatWhen(at)}To bring it back, remove the automation and add it again.`);
    expect(fact(pane(c), 'Next start')).toBeUndefined();
    expect(fact(pane(c), 'Acts with')!.textContent).toBe('The key of who calls it');
    await pick(c, 'after_writer');
    expect(fact(pane(c), 'Starts')!.textContent).toBe('Nothing starts it any more');
    expect(fact(pane(c), 'Acts with')).toBeUndefined();
  });

  it('says that nothing starts one whose key has ended, and offers no Run', async () => {
    const at = '2026-12-26T10:00:00Z';
    const s = service();
    // A call ends with the key, and has no time.
    s.says.gap_scan = { ended_starts: [{ start: 'schedule', reason: 'key_ended', ended: at }, { start: 'call', reason: 'key_ended' }] };
    s.files.after_writer.on = { call: {} };
    s.says.after_writer = { ended_starts: [{ start: 'call', reason: 'key_ended' }] };
    const c = await open();
    const WHY = 'the key it belongs to, or one above it, was removed';
    const line = (name: string) => row(c, name).querySelector('.row-line')!.textContent;
    expect(line('gap_scan')).toBe(`No longer starts every day at 07:00, Belgrade, or when called: ${WHY}. Nothing starts it any more.`);
    expect(line('after_writer')).toBe(`No longer starts when called: ${WHY}. Nothing starts it any more.`);
    expect(c.querySelector('.act-run')).toBeNull();
    expect(row(c).querySelector('.act-remove')).not.toBeNull();
    await pick(c);
    expect(fact(pane(c), 'Starts')!.textContent).toBe('Nothing starts it any more');
    expect(fact(pane(c), 'No longer')!.textContent).toContain(`Every day at 07:00, Belgrade, or when called: ${WHY}, ${formatWhen(at)}`);
    expect(fact(pane(c), 'Acts with')).toBeUndefined();
    expect(fact(pane(c), 'Belongs to')!.textContent).toBe(KEY);
  });

  it('says the last skip, with the key it names as a link', async () => {
    const s = service();
    s.says.gap_scan.skipped = { reason: 'refused', error: `${KEY} does not allow it` };
    const c = await open();
    await pick(c);
    const skip = fact(pane(c), 'Last skipped')!;
    expect(skip.textContent).toBe(`${KEY} does not allow it`);
    expect(skip.querySelector('a.key-link')!.textContent).toBe(KEY);
  });

  it('calls another automation by its title, and fills in what was given as it was added', async () => {
    const s = service();
    s.files.gap_scan.on = { event: { event: 'turn.completed', filter: { session: '{inputs.session}', origin: { automation: 'after_writer' } } } };
    s.files.gap_scan.steps = [{ id: 'more', uses: 'run_automation', with: { name: 'after_writer' } }] as never;
    s.sessions = [{ id: 's_caller', title: 'Planning', started: DUE, last: DUE, turns: 1 }];
    const c = await open();
    expect(row(c).querySelector('.row-line')!.textContent).toBe('When an agent finishes a step of After the Writer in one session');
    await pick(c);
    expect(fact(pane(c), 'Starts')!.textContent).toBe('When an agent finishes a step of After the Writer in “Planning”');
    expect(pane(c)!.querySelector('[data-step="more"] .row-line')!.textContent).toBe('Runs After the Writer');
  });

  it('says so when there are none', async () => {
    const s = service();
    s.files = {};
    expect((await open()).querySelector('.empty')!.textContent).toBe('No automations.');
  });
});

describe('whether the last run worked', () => {
  it('marks the row, with the step that failed and why, and opens the run in place', async () => {
    const s = service();
    s.sessions = [{ id: 's_caller', title: 'Planning', started: '2026-12-26T06:00:00Z', last: '2026-12-26T06:00:00Z', turns: 1 }];
    const c = await open();
    expect(mark(row(c))!.getAttribute('data-state')).toBe('failed');
    expect(mark(row(c))!.getAttribute('aria-label')).toBe('step scan failed: the agent Scout was removed');
    expect(cells(row(c))[1]).toBe(`failed, ${formatWhen('2026-12-27T06:00:00Z')}`);
    await pick(c);
    expect([...pane(c)!.querySelectorAll('[data-run]')].map((r) => r.getAttribute('data-run'))).toEqual([R2, R1]);
    expect(cells(run(c, R2))).toEqual(['failed · 12s · Its schedule']);
    await openRun(c, R2);
    expect(fact(run(c, R2), 'Started by')!.textContent).toContain('Its schedule, due');
    const scan = run(c, R2).querySelector('[data-step="scan"]')!;
    expect(scan.querySelector('.form-error')!.textContent).toBe('the agent Scout was removed');
    expect(run(c, R2).querySelector('[data-step="file"]')!.textContent).toContain('not started');
    // Another opens in its place: its result is folded, its step links to its session.
    await openRun(c, R1);
    expect(run(c, R2).querySelector('[data-step]')).toBeNull();
    expect(fact(run(c, R1), 'Started by')!.textContent).toBe('A call in Planning');
    expect([...run(c, R1).querySelectorAll('details')].map((d) => [d.open, d.querySelector('summary')!.textContent, d.querySelector('pre')!.textContent])).toEqual([
      [false, 'Result', 'Two gaps.'],
      [false, 'Result of the run', 'Two issues filed.'],
    ]);
    await press(run(c, R1).querySelector('[data-session-link="s_scan"]'));
    expect(window.location.pathname).toBe('/');
  });

  it('says which step started a run, and opens the run that step is of', async () => {
    const s = service();
    s.views[R1] = { ...s.views[R1], trigger: 'step', session: undefined, origin: { kind: 'automation', automation: 'upper', run: R2, step: 'below' } };
    const c = await open();
    await pick(c);
    await openRun(c, R1);
    const by = fact(run(c, R1), 'Started by')!;
    expect(by.textContent).toBe('Step below of another run');
    expect(by.querySelector('a, button')).not.toBeNull();
  });

  it('says in full why a run ended when no step failed', async () => {
    const s = service();
    const why = 'its outputs could not be filled in: the step scan has no such field';
    Object.assign(s.runs[0], { error: why, failed_step: undefined });
    const c = await open(`/automations#${R2}`);
    expect([...run(c, R2).querySelectorAll('.form-error')].map((x) => x.textContent)).toContain(why);
    Object.assign(s.runs[0], { failed_step: 'scan' });
    unmountAll();
    const again = await open(`/automations#${R2}`);
    expect([...run(again, R2).querySelectorAll('.form-error')].map((x) => x.textContent)).not.toContain(why);
  });

  it('is one read for the list, and two more for the one open', async () => {
    const s = service();
    // The cockpit reads the ons once for its sessions' waits, on every page.
    const reads = () => s.log.filter((r) => /^\/(automations|ons|keys)/.test(r.path)).map((r) => r.path).filter((p, i, all) => p !== '/ons' || all.indexOf(p) !== i);
    const c = await open();
    expect(reads()).toEqual(['/automations']);
    s.log.length = 0;
    await pick(c);
    expect(reads()).toEqual(['/automations/gap_scan', '/automations/runs?limit=20&automation=gap_scan']);
    unmountAll();
    // A run in the address is one more. It has ended, so opening it reads nothing again.
    s.log.length = 0;
    await open(`/automations#${R2}`);
    expect(reads().sort()).toEqual(['/automations', '/automations/gap_scan', `/automations/runs/${R2}`, '/automations/runs?limit=20&automation=gap_scan'].sort());
  });

  it('shows older runs when asked', async () => {
    const s = service();
    s.runs = Array.from({ length: 25 }, (_, i) => ({ id: `ar_${String(i).padStart(16, '0')}`, automation: 'gap_scan', state: 'completed', started: '2026-12-26T06:00:00Z' }));
    const c = await open();
    await pick(c);
    expect(pane(c)!.querySelectorAll('[data-run]').length).toBe(20);
    await press(pane(c)!.querySelector('.auto-older'));
    expect(pane(c)!.querySelectorAll('[data-run]').length).toBe(25);
    expect(pane(c)!.querySelector('.auto-older')).toBeNull();
  });
});

describe('what runs now, and how it stops', () => {
  it('moves on screen as the events come, and no timer reads', async () => {
    const s = service();
    atWork(s);
    const c = await open();
    await pick(c);
    await openRun(c, R3);
    await heard();
    expect(mark(row(c))!.getAttribute('data-state')).toBe('working');
    expect(run(c, R3).querySelector('[data-step="file"]')!.textContent).toContain('waiting');
    s.log.length = 0;
    // Less than the silence after which the stream is taken as dropped.
    await pass(40_000);
    expect(s.log.filter((r) => /^\/(automations|ons)/.test(r.path))).toEqual([]);
    s.views[R3].steps = [{ id: 'scan', uses: 'ask_agent', state: 'completed', result: 'Done.' }, { id: 'file', uses: 'ask_agent', state: 'working' }];
    await s.send('automation.step.ended', { automation: { name: 'gap_scan', run: R3, step: 'scan' }, state: 'completed' });
    await heard();
    expect(run(c, R3).querySelector('[data-step="file"] [data-state]')!.getAttribute('data-state')).toBe('working');
    // Only the run open is read for a step.
    expect(s.log.map((r) => r.path)).toEqual([`/automations/runs/${R3}`]);
    Object.assign(s.runs[0], { state: 'completed', ended: '2026-12-27T09:01:00Z' });
    await s.send('automation.run.ended', { automation: { name: 'gap_scan', run: R3 }, state: 'completed' });
    await heard();
    expect(mark(row(c))!.getAttribute('data-state')).toBe('completed');
    expect(run(c, R3).querySelector('.act-stop')).toBeNull();
  });

  it('stops from its row and from the run, and then says it was stopped', async () => {
    const s = service();
    atWork(s);
    const c = await open();
    expect(row(c, 'after_writer').querySelector('.act-stop')).toBeNull();
    await pick(c);
    expect(run(c, R2).querySelector('.act-stop')).toBeNull();
    expect(row(c).querySelector('.act-stop')).not.toBeNull();
    await press(run(c, R3).querySelector('.act-stop'));
    expect(writes(s).map((r) => r.path)).toEqual([`/automations/runs/${R3}/stop`]);
    expect(mark(run(c, R3))!.getAttribute('data-state')).toBe('canceled');
    expect(row(c).querySelector('.act-stop')).toBeNull();
  });

  it('says why a stop was refused, and takes one that had ended as ended', async () => {
    const s = service();
    atWork(s);
    s.fail[`POST /automations/runs/${R3}/stop`] = [403, { error: POLICY }];
    const c = await open();
    await press(row(c).querySelector('.act-stop'));
    expect(alertIn(row(c))).toBe(POLICY);
    s.fail[`POST /automations/runs/${R3}/stop`] = [409, { error: 'this run has ended' }];
    s.runs[0].state = 'completed';
    await press(row(c).querySelector('.act-stop'));
    expect(alertIn(row(c))).toBeUndefined();
    expect(mark(row(c))!.getAttribute('data-state')).toBe('completed');
  });
});

describe('what it may do', () => {
  it('links once to the key it belongs to, where its lines are, and says whose it is', async () => {
    const s = service();
    const c = await open();
    await pick(c);
    const of = fact(pane(c), 'Belongs to')!;
    expect(of.textContent).toBe(KEY);
    expect(of.querySelector('code a')).not.toBeNull();
    expect(fact(pane(c), 'Acts with')!.textContent).toBe('That key; when called, the key of who calls it');
    expect(pane(c)!.querySelectorAll('a[href^="/keys"]').length).toBe(1);
    await press(of.querySelector('a'));
    expect(window.location.pathname + window.location.hash).toBe(`/keys#${KEY}`);
    expect(c.querySelector('.info-panel')!.textContent).toContain('Scout');
    unmountAll();
    s.agents = [{ id: 'a_1', name: 'Planner', harness: 'claude', access: 'subscription', key_id: KEY }];
    s.files.gap_scan.on = { call: {} };
    const again = await open('/automations#gap_scan');
    expect(fact(pane(again), 'Belongs to')!.textContent).toBe(`The key of Planner, ${KEY}`);
    expect(fact(pane(again), 'Acts with')!.textContent).toBe('The key of who calls it');
  });

  it('says so when your key may not read the key it belongs to', async () => {
    const s = service();
    Object.assign(s.says.gap_scan, { key: undefined });
    const c = await open();
    await pick(c);
    expect(fact(pane(c), 'Belongs to')!.textContent).toBe('A key your key may not read');
    expect(pane(c)!.querySelector('a[href^="/keys"]')).toBeNull();
  });

  it('says nothing of keys on a service without them', async () => {
    const s = service();
    s.openapi = { ...OPENAPI, paths: { ...OPENAPI.paths, '/api/v0/keys/me': {} } };
    Object.assign(s.says.gap_scan, { key: undefined });
    const c = await open('/automations#gap_scan');
    expect(fact(pane(c), 'Starts')).toBeDefined();
    expect(fact(pane(c), 'Belongs to')).toBeUndefined();
    expect(fact(pane(c), 'Acts with')).toBeUndefined();
  });
});

describe('Run', () => {
  it('has a field for each input, only where a call may start it, and opens the run', async () => {
    const s = service();
    const c = await open();
    expect(row(c, 'after_writer').querySelector('.act-run')).toBeNull();
    await press(row(c).querySelector('.act-run'));
    const input = (n: string) => c.querySelector<HTMLInputElement>(`[name="input-${n}"]`)!;
    expect(input('session').placeholder).toBe('s_caller');
    expect(input('repo').placeholder).toBe('StaysUp/agentbus');
    await type(input('days'), '3');
    await submit(c);
    expect(writes(s)[0]).toMatchObject({ path: '/automations/gap_scan/runs', body: { inputs: { days: 3 } } });
    expect(c.querySelector('.new-dialog')).toBeNull();
    expect(window.location.hash).toBe(`#${R3}`);
    expect(run(c, R3).querySelector('[data-step="scan"]')!.textContent).toContain('working');
  });

  it('lets the service refuse a numeric input without sending a rounded value', async () => {
    const s = service();
    const c = await open();
    await press(row(c).querySelector('.act-run'));
    const field = c.querySelector<HTMLInputElement>('[name="input-days"]')!;
    s.fail['POST /automations/gap_scan/runs'] = [400, { error: 'inputs: days must be a integer' }];
    await type(field, '1000000000000000128');
    await submit(c);
    expect(writes(s)[0].body!.inputs).toEqual({ days: '1000000000000000128' });
    expect(alertIn(field.closest('.nd-field'))).toBe('inputs: days must be a integer');
    expect(field.value).toBe('1000000000000000128');
  });

  it('shows a refusal by its input, any other below, and sends the same press with the same key', async () => {
    const s = service();
    const c = await open();
    await press(row(c).querySelector('.act-run'));
    s.fail['POST /automations/gap_scan/runs'] = [400, { error: 'inputs: days must be a integer' }];
    await type(c.querySelector('[name="input-days"]'), 'three');
    await submit(c);
    expect(writes(s)[0].body!.inputs).toEqual({ days: 'three' });
    expect(alertIn(c.querySelector('[name="input-days"]')!.closest('.nd-field'))).toBe('inputs: days must be a integer');
    s.fail['POST /automations/gap_scan/runs'] = [403, { error: POLICY }];
    await submit(c);
    expect(alertIn(c.querySelector('.auto-run'))).toBe(POLICY);
    const keys = writes(s).map((r) => r.body!.idempotency_key);
    expect(keys[0]).toBe(keys[1]);
    await type(c.querySelector('[name="input-days"]'), '4');
    await submit(c);
    expect(writes(s)[2].body!.idempotency_key).not.toBe(keys[0]);
  });
});

describe('A number typed in an input', () => {
  const inputs = { properties: { chat: { type: 'integer' }, share: { type: 'number' } } };
  it('goes as the number it is', () => {
    expect(inputValues(inputs, { chat: ' 42 ', share: '0.1' })).toEqual({ chat: 42, share: 0.1 });
    expect(inputValues(inputs, { chat: '-9007199254740991', share: '1e20' })).toEqual({ chat: -9007199254740991, share: 1e20 });
    // Past the safe range, and still exactly a number.
    expect(inputValues(inputs, { chat: '9007199254740992' })).toEqual({ chat: 9007199254740992 });
  });
  it('goes as typed when a number here cannot hold it, never as another one', () => {
    expect(inputValues(inputs, { chat: '1234567890123456789' })).toEqual({ chat: '1234567890123456789' });
    expect(inputValues(inputs, { chat: '-9007199254740993' })).toEqual({ chat: '-9007199254740993' });
    // JSON would carry Infinity as null.
    expect(inputValues(inputs, { share: '1e400' })).toEqual({ share: '1e400' });
  });
  it('does not send a different decimal value through JSON serialization', () => {
    expect(inputValues(inputs, { chat: '1000000000000000128' })).toEqual({ chat: '1000000000000000128' });
    expect(inputValues(inputs, { chat: '9.007199254740993e15' })).toEqual({ chat: '9.007199254740993e15' });
    expect(inputValues(inputs, { share: '1.00000000000000001' })).toEqual({ share: '1.00000000000000001' });
    expect(inputValues(inputs, { share: '1e-400' })).toEqual({ share: '1e-400' });
  });
  it('accepts equivalent decimal spellings', () => {
    expect(inputValues(inputs, { chat: '4.2e1', share: '0.1000' })).toEqual({ chat: 42, share: 0.1 });
    expect(inputValues(inputs, { share: '-0.00' })).toEqual({ share: -0 });
  });
});

describe('a switch', () => {
  const inputs = { properties: { deep: { type: 'boolean' }, quiet: { type: 'boolean', default: true }, note: { type: 'string' } }, required: ['deep'] };
  it('is sent as it shows, untouched too', () => {
    expect(inputValues(inputs, {})).toEqual({ deep: false });
    expect(inputValues(inputs, { deep: true, quiet: false })).toEqual({ deep: true, quiet: false });
    // One given as it was added shows so, and the service fills it in.
    expect(inputValues(inputs, {}, { deep: true })).toEqual({});
  });
  it('runs with it off when it was left off', async () => {
    const s = service();
    (s.files.gap_scan as { inputs: object }).inputs = inputs;
    const c = await open();
    await press(row(c).querySelector('.act-run'));
    await submit(c);
    expect(writes(s)[0].body!.inputs).toEqual({ deep: false });
  });
});

describe('Remove', () => {
  it('asks first, says its runs stop, and closes its detail', async () => {
    const s = service();
    const c = await open();
    await pick(c);
    await press(row(c).querySelector('.act-remove'));
    expect(writes(s)).toEqual([]);
    expect(c.querySelector('.auto-remove-ask .nd-note')!.textContent).toBe('Its runs at work stop, and nothing starts it again. Its agents and the key it belongs to stay. To bring it back, add its file again: copy that from its detail first.');
    await press(c.querySelector('.confirm-go'));
    expect(writes(s).map((r) => [r.method, r.path])).toEqual([['DELETE', '/automations/gap_scan']]);
    expect(row(c)).toBeNull();
    expect(pane(c)).toBeNull();
  });

  it('says why it was refused, and keeps it', async () => {
    const s = service();
    s.fail['DELETE /automations/gap_scan'] = [403, { error: POLICY }];
    const c = await open();
    await press(row(c).querySelector('.act-remove'));
    await press(c.querySelector('.confirm-go'));
    expect(alertIn(c.querySelector('.auto-remove-ask'))).toBe(POLICY);
    expect(row(c)).not.toBeNull();
  });
});

describe('Add', () => {
  const PLAN = { valid: true, name: 'gap_scan', package: gapScan(), steps: ['First, scan calls ask_agent (POST /api/v0/turns).'], agents: [{ name: 'Scout', met: false }, { name: 'Steward' }], integrations: [{ name: 'github', met: true }], key: 'The words of the service.', lines: { allow: [{ action: 'startTurn', on: 'Agent::Scout' }, { action: 'registerOn', on: 'Session::' }] } };
  const start = async (s: ReturnType<typeof service>) => {
    delete s.files.gap_scan;
    const c = await open();
    await press(c.querySelector('.new-automation'));
    return c;
  };
  const go = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('.auto-new-go')!;

  it('shows the dry run of a pasted file first, and adds on a second press', async () => {
    const s = service();
    s.plan = PLAN;
    const c = await start(s);
    expect(go(c).disabled).toBe(true);
    await type(c.querySelector('[name="file"]'), FILE);
    await settle();
    await type(c.querySelector('[name="input-session"]'), 's_caller');
    expect(go(c).textContent).toBe('Check');
    await submit(c);
    expect(writes(s).map((r) => r.body)).toEqual([{ file: FILE, with: { session: 's_caller' }, dry_run: true }]);
    const plan = c.querySelector('.auto-plan')!;
    // The steps in the detail's own words, with the defaults filled in, and none of the service's.
    expect([...plan.querySelectorAll('[data-step]')].map((x) => [x.querySelector('.row-name')!.textContent, x.querySelector('.row-line')!.textContent, cells(x)[0]])).toEqual([
      ['scan', 'Asks Scout: Scan the record. Reply in parts.', 'At once'],
      ['open', 'Uses list_pull_requests of github', 'At once'],
      ['file', 'Asks Steward: Drafts for StaysUp/agentbus: [result of scan]', 'After scan and open'],
    ]);
    expect(plan.textContent).not.toContain('POST');
    expect(plan.textContent).toContain('Not here: agent Scout.');
    expect(plan.textContent).toContain('Your key may not see whether these are here: agent Steward.');
    // What the key that adds it must allow, whose it is, and that nobody hears.
    expect([...plan.querySelectorAll(':scope > .nd-note')].map((x) => x.textContent)).toEqual([
      'start turn on agent Scout, set a schedule or a watch',
      'It belongs to your key and ends with it. A run that starts by itself acts with your key, and one that is called with the key of who calls it.',
      "No session hears the result, unless an agent calls it: then that agent's session does. Read it on this page, under the run.",
    ]);
    expect(plan.textContent).not.toMatch(/Its key|The words of the service/);
    expect(go(c).textContent).toBe('Add');
    // What changes after the check is checked again.
    await type(c.querySelector('[name="input-session"]'), 's_other');
    expect(c.querySelector('.auto-plan')).toBeNull();
    expect(go(c).textContent).toBe('Check');
    await submit(c);
    await submit(c);
    expect(writes(s).at(-1)!.body).toEqual({ file: FILE, with: { session: 's_other' } });
    expect(c.querySelector('.new-dialog')).toBeNull();
    expect(row(c)).not.toBeNull();
    expect(pane(c)!.getAttribute('aria-label')).toBe('Daily gap scan');
  });

  it.each([
    [{ call: {} }, 'A run acts with the key of who calls it.', "No session hears the result, unless an agent calls it: then that agent's session does."],
    [{ schedule: { every: '1d' } }, 'A run that starts by itself acts with your key.', 'No session hears the result.'],
  ])('says with which key the runs of one started by %j act, and who hears', async (on, key, hears) => {
    const s = service();
    s.plan = { valid: true, package: { ...gapScan(), on } };
    const c = await start(s);
    await type(c.querySelector('[name="file"]'), FILE);
    await submit(c);
    expect([...c.querySelectorAll('.auto-plan > .nd-note')].map((x) => x.textContent)).toEqual([`It belongs to your key and ends with it. ${key}`, `${hears} Read it on this page, under the run.`]);
    expect(c.querySelector('.auto-plan')!.textContent).not.toContain('must allow');
  });

  it('says only what holds for every automation when the service leaves its file out', async () => {
    const s = service();
    // lines tell that it starts by itself, and are not guessed from.
    s.plan = { ...PLAN, package: undefined };
    const c = await start(s);
    await type(c.querySelector('[name="file"]'), FILE);
    await submit(c);
    expect(go(c).textContent).toBe('Add');
    expect([...c.querySelectorAll('.auto-plan > .nd-note:not(.auto-needs)')].map((x) => x.textContent)).toEqual([
      'It belongs to your key and ends with it.',
      "No session hears the result, unless an agent calls it: then that agent's session does. Read it on this page, under the run.",
    ]);
  });

  it.each([{}, { allow: [] }])('says nothing of what your key must allow for the lines %j, and shows a refusal of them', async (lines) => {
    const s = service();
    s.plan = { ...PLAN, lines };
    const c = await start(s);
    await type(c.querySelector('[name="file"]'), FILE);
    await submit(c);
    expect(c.querySelector('.auto-plan')!.textContent).not.toMatch(/must allow|all its maker may|nothing/);
    s.plan = { ...PLAN, lines, valid: false, field: 'lines', error: 'refused' };
    await type(c.querySelector('[name="file"]'), FILE + '\n');
    await submit(c);
    expect(alertIn(c.querySelector('.auto-new'))).toBe('refused');
  });

  it('has what was typed and the titles of others in the steps, refused or not, and no steps of what is no file', async () => {
    const s = service();
    const c = await start(s);
    await type(c.querySelector('[name="file"]'), FILE);
    await settle();
    await type(c.querySelector('[name="input-session"]'), 's_typed');
    const steps = [{ id: 'more', uses: 'run_automation', with: { name: 'after_writer' } }, { id: 'tell', uses: 'ask_agent', with: { agent: 'Steward', prompt: 'Tell {inputs.session}' } }];
    s.plan = { valid: false, field: 'on', error: 'on: names nothing', package: { ...gapScan(), steps } };
    await submit(c);
    expect([...c.querySelectorAll('.auto-plan [data-step] .row-line')].map((x) => x.textContent)).toEqual(['Runs After the Writer', 'Asks Steward: Tell s_typed']);
    // It names no line and cannot be added, so of keys and runs it says nothing.
    expect(c.querySelector('.auto-plan')!.textContent).not.toMatch(/must allow|Its runs/);
    s.plan = { valid: false, field: 'file', error: 'file: is not YAML' };
    await submit(c);
    expect(c.querySelector('.auto-plan')).toBeNull();
  });

  it('opens the one added where its pane said it is not here, with no event to say so', async () => {
    const s = service();
    s.plan = PLAN;
    delete s.files.gap_scan;
    const c = await open('/automations#gap_scan');
    expect(pane(c)!.textContent).toContain('It is not here now');
    await press(c.querySelector('.new-automation'));
    await type(c.querySelector('[name="file"]'), FILE);
    await settle();
    await submit(c);
    await submit(c);
    expect(c.querySelector('.new-dialog')).toBeNull();
    expect(pane(c)!.textContent).not.toContain('It is not here now');
    expect(pane(c)!.querySelector('[data-step="scan"]')).not.toBeNull();
  });

  it('adds from a package, with a field for each of its inputs', async () => {
    const s = service();
    s.plan = PLAN;
    s.packages = [{ kind: 'automation', package: 'gap_scan', title: 'Daily gap scan', version: 1 }];
    const c = await start(s);
    await press(c.querySelector('[name="from"]'));
    await press(document.querySelector('[data-value="gap_scan"]'));
    expect(c.querySelector('[name="file"]')).toBeNull();
    await type(c.querySelector('[name="input-session"]'), 's_caller');
    await submit(c);
    await submit(c);
    expect(writes(s).map((r) => r.body)).toEqual([
      { from: { package: 'gap_scan' }, with: { session: 's_caller' }, dry_run: true },
      { from: { package: 'gap_scan' }, with: { session: 's_caller' } },
    ]);
  });

  it('shows each refusal by its field, and offers no Add', async () => {
    const s = service();
    const c = await start(s);
    await type(c.querySelector('[name="file"]'), FILE);
    await settle();
    const field = (n: string) => c.querySelector(`[name="${n}"]`)!.closest('.nd-field');
    s.plan = { valid: false, field: 'steps[0].uses', error: 'steps[0].uses: names no tool here' };
    await submit(c);
    expect(alertIn(field('file'))).toBe('steps[0].uses: names no tool here');
    expect(go(c).textContent).toBe('Check');
    s.plan = { valid: false, field: 'with', error: 'with: session is required' };
    await submit(c);
    expect(alertIn(field('input-session'))).toBe('with: session is required');
    expect(alertIn(field('file'))).toBeUndefined();
    s.plan = { ...PLAN, valid: false, field: 'lines', error: 'your key does not allow this It must allow startTurn on Agent::Scout.' };
    await submit(c);
    expect(alertIn(c.querySelector('.auto-plan'))).toBe('your key does not allow this It must allow startTurn on Agent::Scout.');
    // What it needs shows beside the refusal.
    expect(c.querySelector('.auto-needs')!.textContent).toContain('start turn on agent Scout');
    expect(go(c).textContent).toBe('Check');
  });

  it('shows no field of the source before, and checks nothing, while the new one is read', async () => {
    const s = service();
    s.packages = [{ kind: 'automation', package: 'gap_scan', title: 'Daily gap scan', version: 1 }];
    const c = await start(s);
    await type(c.querySelector('[name="file"]'), FILE.replaceAll('session', 'other'));
    await settle();
    expect(c.querySelector('[name="input-other"]')).not.toBeNull();
    let letGo = () => {};
    s.hold['GET /packages/automation/gap_scan'] = new Promise((r) => (letGo = r));
    await press(c.querySelector('[name="from"]'));
    await press(document.querySelector('[data-value="gap_scan"]'));
    expect(c.querySelector('[name^="input-"]')).toBeNull();
    expect(c.querySelector('.new-dialog .loading')).not.toBeNull();
    expect(go(c).disabled).toBe(true);
    await submit(c);
    expect(writes(s)).toEqual([]);
    await act(async () => letGo());
    await settle();
    expect(c.querySelector('[name="input-session"]')).not.toBeNull();
    expect(go(c).disabled).toBe(false);
  });

  it('says why an add, or the check itself, was refused', async () => {
    const s = service();
    const c = await start(s);
    await type(c.querySelector('[name="file"]'), FILE);
    s.plan = PLAN;
    await submit(c);
    s.plan = null;
    s.fail['POST /automations'] = [409, { error: 'an automation of that name is there already; remove it first' }];
    await submit(c);
    expect(alertIn(c.querySelector('.auto-new'))).toContain('there already');
    s.fail['POST /automations'] = [403, { error: POLICY }];
    await type(c.querySelector('[name="file"]'), `${FILE}\n`);
    await submit(c);
    expect(alertIn(c.querySelector('.auto-new'))).toBe(POLICY);
  });
});

describe('a key that may not read', () => {
  it('says so in the words of the service when it may not list', async () => {
    const s = service();
    s.fail['GET /automations'] = [403, { error: POLICY }];
    expect((await open()).querySelector('.pg-main .form-error')!.textContent).toContain(POLICY);
  });

  it.each([403, 500])('opens the run or the automation its address names when the list answers %i', async (status) => {
    const s = service();
    s.fail['GET /automations'] = [status, { error: POLICY }];
    const c = await open(`/automations#${R2}`);
    expect(run(c, R2).querySelector('[data-step="scan"]')).not.toBeNull();
    expect(fact(pane(c), 'Next start')!.textContent).toBe(formatWhen(DUE));
    expect(fact(pane(c), 'Last skipped')!.textContent).toContain('its run before had not ended');
    expect(c.querySelector('.pg-main .form-error')!.textContent).toContain(POLICY);
    unmountAll();
    expect(pane(await open('/automations#gap_scan'))!.getAttribute('aria-label')).toBe('Daily gap scan');
  });

  it('opens it while the list is still being read', async () => {
    const s = service();
    s.hold['GET /automations'] = new Promise(() => {});
    const c = await open(`/automations#${R2}`);
    expect(run(c, R2).querySelector('[data-step="scan"]')).not.toBeNull();
  });

  it('has no heading for runs it did not read', async () => {
    const s = service();
    s.fail['GET /automations/gap_scan'] = [403, { error: POLICY }];
    const c = await open('/automations#gap_scan');
    expect(pane(c)!.querySelector('.form-error')!.textContent).toContain(POLICY);
    expect(pane(c)!.textContent).not.toContain('Runs');
  });

  it('says that it may not read the runs, which is not that there are none', async () => {
    const s = service();
    s.runsHidden = true;
    const c = await open();
    expect(cells(row(c))[1]).toBe('Not known');
    expect(row(c).querySelector('[title="Your key may not read its runs."]')).not.toBeNull();
    expect(mark(row(c))).toBeNull();
    await pick(c);
    expect(pane(c)!.querySelector('.empty')!.textContent).toBe('Your key may not read its runs.');
    expect(pane(c)!.querySelector('[aria-label="Steps"]')).not.toBeNull();
    unmountAll();
    const none = service();
    none.runs = [];
    const again = await open();
    expect(cells(row(again))[1]).toBe('—');
    await pick(again);
    expect(pane(again)!.querySelector('.empty')!.textContent).toBe('No runs.');
  });

  it('says that one is not here, and that its runs could not be read', async () => {
    const s = service();
    s.fail['GET /automations/runs'] = [403, { error: POLICY }];
    const c = await open('/automations#removed_auto');
    expect(pane(c)!.textContent).toContain('It is not here now');
    expect(pane(c)!.querySelector('.form-error')!.textContent).toContain(POLICY);
  });

  it('says at once why the service could not be asked at all', async () => {
    const s = service();
    s.fail['GET /openapi.json'] = [500, { error: 'the store failed' }];
    const c = await open('/automations#gap_scan');
    expect(pane(c)!.querySelector('.form-error')).not.toBeNull();
    expect(pane(c)!.querySelector('.loading')).toBeNull();
  });

  // The page over a service that fails the asks named, in order: the list asks first,
  // then the pane.
  const over = async (fails: number[]) => {
    const list = [{ name: 'gap_scan', version: 1, title: 'Daily gap scan', summary: '', on: { call: {} }, added: DUE }];
    const api = { list: async () => list, one: async () => ({ id: 'am_1', added: DUE, package: gapScan() }), runs: async () => ({ runs: [], more: false, hidden: false }) } as unknown as AutomationsApi;
    let asked = 0;
    const heard = new Set<() => void>();
    const feed = { follow: (_l: string, read: () => void) => (heard.add(read), () => void heard.delete(read)) } as unknown as ListFeed;
    const source = {
      automations: async () => {
        if (fails.includes(asked++)) throw new Error('the store failed');
        return api;
      },
    };
    window.history.replaceState(null, '', '/automations#gap_scan');
    const { container } = await render(<AutomationsPage source={source} feed={feed} nav={{} as never} />);
    await settle();
    const tell = async () => {
      await act(async () => heard.forEach((read) => read()));
      await settle();
    };
    return { c: container, tell };
  };
  it('does not hold the list for a pane that failed', async () => {
    const { c } = await over([1]);
    expect(row(c)).not.toBeNull();
    expect(c.querySelector('.pg-main .loading')).toBeNull();
    expect(pane(c)!.querySelector('.form-error')!.textContent).toContain('the store failed');
  });
  it('says over what is drawn that it could not be read again', async () => {
    const { c, tell } = await over([3]);
    expect(pane(c)!.querySelector('.form-error')).toBeNull();
    await tell();
    expect(pane(c)!.querySelector('.form-error')!.textContent).toBe('the store failed Read again');
    expect(pane(c)!.querySelector('[data-step="scan"]')).not.toBeNull();
    await tell();
    expect(pane(c)!.querySelector('.form-error')).toBeNull();
  });
  it('hears of an ended start by its key, when it may not read the ons', async () => {
    const s = service();
    const c = await open();
    // The read that follows the stream's start is over.
    await heard();
    s.says.gap_scan = { ended_starts: [{ start: 'schedule', reason: 'key_ended' }, { start: 'call', reason: 'key_ended' }] };
    await heard();
    expect(mark(row(c))!.getAttribute('data-state')).toBe('failed');
    await s.send('key.revoked', { key: { id: KEY } });
    await heard();
    expect(mark(row(c))!.getAttribute('data-state')).toBe('needs');
  });

  it('opens a run whose automation is not there any more', async () => {
    const s = service();
    delete s.files.gap_scan;
    const c = await open(`/automations#${R2}`);
    expect(pane(c)!.textContent).toContain('It is not here now');
    expect(run(c, R2).querySelector('[data-step="scan"]')).not.toBeNull();
  });

  it('says a run that does not exist does not', async () => {
    service();
    const c = await open('/automations#ar_00000000000000ff');
    expect(pane(c)!.textContent).toContain('no such run');
  });
});

describe('a service without the routes', () => {
  it('leaves the page out of the menu, and says so at its address', async () => {
    const s = service();
    s.openapi = { ...OPENAPI, paths: {} };
    const c = await open();
    expect(c.querySelector('.pg-main .empty')!.textContent).toBe('This service has no automations.');
    expect(c.querySelector('.new-automation')).toBeNull();
    unmountAll();
    const other = await open('/agents');
    expect(other.querySelector('.pg-list a[href="/automations"]')).toBeNull();
    expect(s.log.some((r) => r.path.startsWith('/automations'))).toBe(false);
  });
  it('is known by its description', () => {
    expect(hasAutomations(OPENAPI)).toBe(true);
    expect(hasAutomations({ paths: {} })).toBe(false);
    expect(hasAutomations(null)).toBe(false);
  });
});

describe('it opens whole, once', () => {
  // Each state of the page that differs, a turn of the loop at a time.
  const states = async (c: HTMLElement, go: () => Promise<unknown>) => {
    const says = () => `${c.querySelector('.pg-main .loading') ? 'loading' : `${c.querySelectorAll('[data-automation]').length} rows`} | ${pane(c)?.getAttribute('aria-label') ?? 'no pane'}${pane(c)?.querySelector('.loading') ? ' loading' : ''}`;
    const html = () => c.querySelector('#page')?.outerHTML;
    const out: string[] = [];
    let last = html();
    await go();
    for (let i = 0; i < 40; i++) {
      if (html() !== last) out.push(says());
      last = html();
      await flush();
    }
    return out;
  };
  const gate = (s: ReturnType<typeof service>, path: string) => {
    let letGo = () => {};
    s.hold[path] = new Promise((r) => (letGo = r));
    return () => act(async () => letGo());
  };

  it('draws the list once every part of it is read, with the run its address names', async () => {
    const s = service();
    const list = gate(s, 'GET /automations');
    const one = gate(s, `GET /automations/runs/${R2}`);
    const c = await open(`/automations#${R2}`);
    expect(c.querySelectorAll('[data-automation]').length).toBe(0);
    expect(await states(c, list)).toEqual([]);
    expect(await states(c, one)).toEqual(['2 rows | Daily gap scan']);
    expect(run(c, R2).querySelector('[data-step="scan"]')).not.toBeNull();
  });

  it('keeps the detail before until the one picked is whole, then a loading line when that is slow', async () => {
    const s = service();
    const c = await open();
    await pick(c);
    const letGo = gate(s, 'GET /automations/after_writer');
    await pick(c, 'after_writer');
    expect(pane(c)!.getAttribute('aria-label')).toBe('Daily gap scan');
    expect(row(c, 'after_writer').classList.contains('on')).toBe(true);
    await pass(400);
    expect(pane(c)!.querySelector('.loading')).not.toBeNull();
    expect(await states(c, letGo)).toEqual(['2 rows | After the Writer']);
  });

  it('closes on a second click, and with Esc', async () => {
    service();
    const c = await open();
    await pick(c);
    await pick(c);
    expect(pane(c)).toBeNull();
    await pick(c);
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(pane(c)).toBeNull();
  });
});

describe('a session a step opened', () => {
  const at = '2026-12-27T06:00:00Z';
  const setUp = () => {
    const s = service();
    const origin = { kind: 'automation', automation: 'gap_scan', run: R1, step: 'scan' };
    const base = { started: at, last: at, turns: 1, state: 'completed', agent: 'claude', client: '' };
    s.sessions = [{ ...base, id: 's_scan', title: 'The Steward says: do this', origin }, { ...base, id: 's_caller', title: 'Planning' }];
    s.turns = [{ id: 't_1', session: 's_scan', number: 1, started_seq: 1, started: at, ended: at, asked: at, state: 'completed', agent: 'claude', folder: '', origin }];
    return s;
  };

  it('is off the Sessions list and is not the one that opens, and its run opens it', async () => {
    setUp();
    const c = await open('/');
    expect([...c.querySelectorAll('#sessions [data-session]')].map((x) => x.getAttribute('data-session'))).toEqual(['s_caller']);
    expect(c.querySelector('#convo .colhead-title')!.textContent).toBe('Planning');
    unmountAll();
    const page = await open(`/automations#${R1}`);
    await press(run(page, R1).querySelector('[data-session-link="s_scan"]'));
    expect(window.location.pathname).toBe('/');
    // Its header keeps its own title, which a rename changes, and links back to the run.
    expect(page.querySelector('#convo .colhead-title')!.textContent).toBe('The Steward says: do this');
    const links = [...page.querySelectorAll<HTMLAnchorElement>('#convo a.origin-link')];
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Step scan of Gap scan', `/automations#${R1}`],
      ['Step scan of Gap scan', `/automations#${R1}`],
    ]);
    await press(links[0]);
    expect(run(page, R1).querySelector('[data-step="scan"]')).not.toBeNull();
  });

  it('links to its run beside the path, when it is below another session', async () => {
    const s = setUp();
    Object.assign((s.sessions[0] as { origin: object }).origin, { session: 's_caller', turn: 't_0' });
    const page = await open(`/automations#${R1}`);
    await press(run(page, R1).querySelector('[data-session-link="s_scan"]'));
    expect(page.querySelector('#convo .c-crumb')!.textContent).toBe('Planning');
    expect(page.querySelector('#convo .colhead a.origin-link')?.getAttribute('href')).toBe(`/automations#${R1}`);
  });

  it('is on the map, by its step, with the automation’s title', async () => {
    const s = setUp();
    const titles = async () => {
      const c = await open('/map');
      const out = [...c.querySelectorAll('.map-title')].map((x) => x.textContent);
      unmountAll();
      return out;
    };
    expect(await titles()).toEqual(['Step scan of Gap scan', 'Planning']);
    Object.assign(s.sessions[0], { origin: { ...(s.sessions[0] as { origin: object }).origin, title: 'Daily gap scan' } });
    expect(await titles()).toEqual(['Step scan of Daily gap scan', 'Planning']);
  });

  it('has that title in its header and over its message, and a result has it too', async () => {
    const s = setUp();
    const origin = { ...(s.turns[0] as { origin: object }).origin, title: 'Daily gap scan' };
    // The header takes it from the session, the message from its turn.
    Object.assign(s.sessions[0], { origin });
    const page = await open(`/automations#${R1}`);
    await press(run(page, R1).querySelector('[data-session-link="s_scan"]'));
    expect([...page.querySelectorAll('#convo a.origin-link')].map((a) => a.textContent)).toEqual(['Step scan of Daily gap scan', 'Step scan of Gap scan']);
    unmountAll();
    s.turns = [{ ...s.turns[0], id: 't_9', session: 's_caller', origin: { kind: 'result', automation: 'gap_scan', run: R1, title: 'Daily gap scan' } }];
    const other = await open('/');
    expect(other.querySelector('#convo a.origin-link')!.textContent).toBe('Result of Daily gap scan, sent by AgentBus');
  });
});

describe('the words', () => {
  it('a cron it can say is said, and any other shown as written', () => {
    expect(
      ['0 7 * * *', '30 8,18 * * *', '0 9 * * 1-5', '0 9 * * 1,3', '0 9 * * 7', '5 * * * *', '*/15 * * * *', '0 6 1 * *', '* * * * *'].map(cronWords),
    ).toEqual(['Every day at 07:00', 'Every day at 08:30 and 18:30', 'Every weekday at 09:00', 'Every Monday and Wednesday at 09:00', 'Every Sunday at 09:00', 'Every hour at 05 past', 'Every 15 minutes', 'On day 1 of every month at 06:00', 'Every minute']);
    for (const odd of ['*/7 * * * *', '0 9 1 * 1', '0 9 * 6 *', '0 8-18/2 * * *', '0,30 9 * * *']) expect(cronWords(odd)).toBe(`At cron ${odd}`);
  });
  it('what starts one', () => {
    const say = (on: Parameters<typeof startsWords>[0], given: Record<string, unknown> = {}) => startsWords(on, given, (n) => n.toUpperCase(), (id) => (id === 's1' ? 'Planning' : undefined));
    expect(say({ call: {} })).toBe('When called');
    expect(say({ schedule: { every: '30m' } })).toBe('Every 30 minutes');
    expect(say({ event: { event: 'turn.completed', filter: { agent: '{inputs.who}' } } })).toBe('When an agent finishes');
    expect(say({ event: { event: 'turn.completed', filter: { origin: { automation: '{inputs.which}' } } } })).toBe('When an agent finishes a step of another automation');
    expect(say({ event: { event: 'turn.completed', filter: { agent: '{inputs.who}' } } }, { who: 'Writer' })).toBe('When Writer finishes');
    expect(say({ event: { event: 'turn.completed', filter: { session: 's1' } } })).toBe('When a turn finishes in “Planning”');
    expect(say({ event: { event: 'turn.completed', filter: { session: 's2' } } })).toBe('When a turn finishes in one session');
    expect(say({ event: { event: 'turn.completed', filter: { origin: { automation: 'scan' } } } })).toBe('When an agent finishes a step of SCAN');
    expect(say(null)).toBeUndefined();
  });
  it('what no longer starts one', () => {
    const on = { schedule: { every: '1d' }, event: { event: 'turn.completed', filter: { agent: 'Writer' } }, call: {} };
    const say = (ended: Parameters<typeof endedWords>[1], of: Parameters<typeof endedWords>[0] = on) => endedWords(of, ended, (x) => startsWords(x, {}, (n) => n, () => undefined));
    const both = [{ start: 'schedule', reason: 'run_stopped' }, { start: 'event', reason: 'run_stopped' }] as const;
    expect(say([...both])).toBe('No longer starts every day, or when Writer finishes: a run it was added in was stopped. Still starts when called.');
    expect(say([both[0]])).toBe('No longer starts every day: a run it was added in was stopped. Still starts when Writer finishes, or when called.');
    expect(say([{ start: 'schedule' }, { start: 'event', reason: 'withdrawn' }], { schedule: on.schedule, event: on.event })).toBe('No longer starts every day. No longer starts when Writer finishes: that start was removed. Nothing starts it any more.');
  });
  it('a call that ended with its key is one with the rest, in any order', () => {
    const on = { schedule: { every: '1d' }, call: {} };
    const at = '2026-12-26T10:00:00Z';
    const byKey = [{ start: 'schedule', reason: 'key_ended', ended: at }, { start: 'call', reason: 'key_ended' }] as const;
    for (const ended of [[...byKey], [...byKey].reverse()]) expect(endedStarts(on, ended, (x) => startsWords(x, {}, (n) => n, () => undefined))).toEqual([{ words: 'Every day, or when called: the key it belongs to, or one above it, was removed', at }]);
  });
  it('why a start was skipped, and what a step does and waits for', () => {
    expect(skipWords({ reason: 'missed', times: 1 })).toBe('AgentBus was away when it was due');
    expect(skipWords({ reason: 'refused', error: 'no such agent' })).toBe('no such agent');
    expect(stepWords({ id: 'a', uses: 'run_automation', with: { name: 'gap_scan' } }, {})).toBe('Runs Gap scan');
    const goesOn = { id: 'a', uses: 'ask_agent', with: { agent: 'Scout', session: '{inputs.its}', prompt: 'Go on.' } };
    expect(stepWords(goesOn, { its: '0123456789abcdef' })).toBe('Asks Scout in session 0123456789abcdef: Go on.');
    expect(stepWords(goesOn, {})).toBe('Asks Scout in [input its]: Go on.');
    expect(stepWords({ id: 'a', uses: 'run_automation', with: { name: '{inputs.next_job}' } }, {})).toBe('Runs [input next_job]');
    expect(stepWords({ id: 'a', uses: 'call_api', with: { method: 'GET', path: '/api/v0/turns' } }, {})).toBe('Calls GET /api/v0/turns');
    expect(stepWords({ id: 'a', uses: 'ask_agent', with: { agent: '{inputs.who}', prompt: '{event.turn}' } }, {})).toBe('Asks [input who]: [turn that finished]');
    const steps = [{ id: 'a', uses: 'x' }, { id: 'b', uses: 'x' }, { id: 'c', uses: 'x', needs: [] }];
    expect(steps.map((_, i) => waitWords(steps, i))).toEqual(['At once', 'After a', 'At once']);
  });
  it('a file half typed gives no fields, and never throws', async () => {
    for (const t of ['', 'inputs: [', 'inputs: {properties: 3}', '- a']) expect(await inputsOfFile(t)).toBeUndefined();
    expect((await inputsOfFile('inputs: {properties: {a: null}}'))!.properties).toEqual({ a: {} });
  });
});
