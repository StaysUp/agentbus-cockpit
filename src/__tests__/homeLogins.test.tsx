// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AgentsPage } from '../components/AgentsColumn';
import { AgentsDialog } from '../components/AgentsDialog';
import { RUNNERS_POLL_MS, RUNNERS_SLOW_MS } from '../components/RunnersList';
import { signInOf } from '../components/SignInDot';
import { agentNames } from '../data/agentNames';
import { LiveDataSource } from '../data/LiveDataSource';
import { SETTLE_MS } from '../data/listEvents';
import { nextStep } from '../data/nextStep';
import { RunnerHomeLogin, RunnerInfo, SavedAgent } from '../types';
import { choose, click, ev, flush, liveReplay, MachinesView, packagesFor, render, unmountAll } from './helpers';

const agent: SavedAgent = { id: 'a1', name: 'Helper', harness: 'codex', home: 'agent', access: 'subscription' };
const other: SavedAgent = { ...agent, id: 'a2', name: 'Writer' };
const personal: SavedAgent = { ...other, home: 'person' };
const line = "env -u EXAMPLE  CODEX_HOME='/homes/<one> & two/.codex' codex login";
const home: RunnerHomeLogin = { agent: 'a1', harness: 'codex', home: '/homes/one & two', login: 'no', line };
const machine = (id: string, logins?: RunnerHomeLogin[]): RunnerInfo => ({
  id, name: id, role: 'runner', online: true, last_seen: '2026-12-28T17:00:00Z', labels: [],
  harnesses: [{ name: 'codex', found: true, login: 'yes', signed_in: true }],
  logins,
});
const mac = machine('mac', [home]);
const signedOut: RunnerInfo = { ...mac, harnesses: [{ name: 'codex', found: true, login: 'no' }] };
const agents = (machines?: RunnerInfo[] | null, a = agent) =>
  <AgentsPage foot={{ nav: {} }} agents={[a]} machines={machines} />;
const rows = () => [...document.querySelectorAll<HTMLTableRowElement>('.home-logins tbody tr')];
const pages = ['/agents#a1', '/machines'];

function clipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  return writeText;
}

async function copyCommand(who: string) {
  const button = rows()[0].querySelector('button.copy');
  const label = `Copy login command for ${who} (Codex) on mac`;
  expect(button?.getAttribute('aria-label')).toBe(label);
  expect(button?.getAttribute('title')).toBe(label);
  await click(button);
  expect(document.querySelector('.copy-says')?.textContent).toBe('Copied');
}

function expectPersonalPlan(container: HTMLElement) {
  const row = container.querySelector('.row.agent[data-agent="a2"]');
  expect(row?.querySelector('[data-state="needs"]')?.getAttribute('aria-label')).toBe('Codex is not logged in on mac');
  expect(row?.querySelector('.quota')?.getAttribute('aria-valuenow')).toBe('62');
}

const unavailable = 'Runner reports unavailable';
async function openLogins(path: string, runner?: RunnerInfo, saved = [agent]) {
  vi.useFakeTimers({ now: Date.parse(mac.last_seen) });
  window.history.replaceState(null, '', path);
  vi.stubGlobal('fetch', async () => runner
    ? Response.json({ runners: [runner], pending: [] })
    : Response.json({ error: unavailable }, { status: 503 }));
  const api = new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 'test' });
  const readRunners = vi.fn(() => api.readRunners());
  const usage = [{ runner: mac.id, window: 'primary', used_percent: 38, read_at: mac.last_seen }];
  const { source } = liveReplay([], {
    listAgents: async () => saved,
    readRunners,
    listSubscriptions: async () => ({ subscriptions: [{ harness: 'codex', usage }] }),
    createWorkspace: vi.fn(),
    startInWorkspace: vi.fn(),
  });
  const { container } = await render(<App dataSource={source} />);
  await flush();
  expect(readRunners).toHaveBeenCalled();
  const refresh = async (next?: RunnerInfo) => {
    runner = next;
    readRunners.mockClear();
    // The cockpit polls. The two pages with home reports also refresh on focus.
    if (path === '/') await act(async () => void (await vi.advanceTimersByTimeAsync(RUNNERS_POLL_MS)));
    else await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();
    expect(readRunners).toHaveBeenCalled();
  };
  return { container, refresh };
}

afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('logins in an agent’s own home', () => {
  it('distinguishes the person, the agent and another tool of the same agent in either order', () => {
    const reports: RunnerHomeLogin[] = [home, { ...home, agent: 'a2', login: 'yes' }, { ...home, harness: 'claude', login: 'yes' }];
    for (const logins of [reports, [...reports].reverse()]) {
      const machines = [machine('mac', logins)];
      expect(signInOf(agent, [], machines)?.ok).toBe(false);
      expect(signInOf(other, [], machines)?.ok).toBe(true);
      expect(signInOf({ ...agent, home: 'person' }, [], machines)?.ok).toBe(true);
    }
    expect(signInOf(agent, [], [machine('mac', reports.slice(1))])).toBeUndefined();
    expect(signInOf(agent, [], [machine('mac', [{ ...home, login: 'yes', reason: 'stale' }])])).toBeUndefined();
    expect(signInOf(agent, [], [{ ...signedOut, logins: [{ ...home, login: 'yes' }] }])?.ok).toBe(true);
    expect(nextStep([agent], [], 0, [mac])).toEqual({ kind: 'sign-in', agent });
    expect(nextStep([agent], [], 0, [{ ...mac, online: false, harnesses: [] }])).toEqual({ kind: 'machine-offline', agent, machines: ['mac'] });
  });

  it('shows one row per machine, including missing and stale probes, and only the matching line', async () => {
    window.history.replaceState(null, '', '/agents#a1');
    const { container } = await render(agents([
      machine('mac', [{ ...home, harness: 'claude', line: 'wrong tool' }, { ...home, agent: 'a2', line: 'wrong agent' }, home]),
      machine('box', [{ ...home, login: 'yes', line: 'already signed in' }]),
      machine('old'),
      machine('stale', [{ ...home, reason: 'stale', own: true, line: 'expired' }]),
      machine('new', [{ ...home, login: 'unknown', own: true, line: 'unverified' }]),
    ]));
    expect(rows().map((r) => r.cells[0].textContent)).toEqual(['mac', 'box', 'old', 'stale', 'new']);
    // The whole of each line. What a machine cannot tell is never a no.
    expect(rows().map((r) => r.cells[1].textContent!.trim())).toEqual(['Logged in: no', 'Logged in: yes', 'Login not reported yet', 'Login not known: stale', 'Login not known']);
    // A login that ran out can still read yes, and the turn's error sends the person here.
    expect(rows().map((r) => r.querySelector('button')?.getAttribute('aria-label'))).toEqual([
      'Copy login command for Helper (Codex) on mac', 'Copy login command for Helper (Codex) on box', undefined, undefined, undefined,
    ]);
    for (const text of [line, home.home!, 'wrong tool', 'wrong agent']) expect(container.textContent).not.toContain(text);
  });

  it('gives the command to select when it cannot be copied: it is nowhere on the page', async () => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: undefined }));
    window.history.replaceState(null, '', '/agents#a1');
    const { container } = await render(agents([mac]));
    await click(rows()[0].querySelector('button.copy'));
    expect(document.querySelector('.copy-says pre')?.textContent).toBe(line);
    expect(container.textContent).not.toContain(line);
  });

  it('only shows the home table for an agent on a plan in its own home', async () => {
    window.history.replaceState(null, '', '/agents#a1');
    const { root, container } = await render(agents([mac], { ...agent, home: 'person' }));
    expect(container.querySelector('.home-logins')).toBeNull();
    const { access: _access, ...withoutAccess } = agent;
    for (const a of [{ ...agent, access: 'api' }, { ...agent, access: 'none' }, withoutAccess as SavedAgent]) {
      await act(async () => root.render(agents([mac], a)));
      expect(container.querySelector('.info-panel')?.textContent).toContain(agent.name);
      expect(container.querySelector('.home-logins')).toBeNull();
      expect(container.textContent).not.toContain(line);
    }
  });

  it('never invents a machine or a sign-in command', async () => {
    window.history.replaceState(null, '', '/agents#a1');
    const { root, container } = await render(agents([mac]));
    for (const none of [undefined, null, []]) {
      await act(async () => root.render(agents(none)));
      expect(rows()).toHaveLength(0);
      expect(container.querySelector('.info-panel')?.textContent).toContain('Login not known');
      expect(container.textContent?.includes('no machines reported')).toBe(Array.isArray(none));
    }
    await act(async () => root.render(agents([machine('mac', [{ ...home, line: undefined }])])));
    expect(rows()[0].textContent).toContain('no');
    expect(rows()[0].querySelector('button')).toBeNull();
  });

  it('only gives advice about the person’s CLI when the agent uses it', async () => {
    const access = [{ kind: 'subscription', label: 'Subscription', models: [], any_model: true }, { kind: 'api', label: 'API key', models: [], any_model: true }];
    const harnesses = [{ name: 'claude', found: true, access }, { name: 'codex', found: true, access }];
    const out: RunnerInfo = { ...mac, harnesses: [{ name: 'claude', found: true, login: 'no' }, { name: 'codex', found: true, login: 'no' }] };
    const fault = () => document.querySelector('.sign-in-fault')?.textContent;
    const open = async (edit?: SavedAgent) => {
      unmountAll();
      await render(<AgentsDialog loadHarnesses={async () => harnesses} {...packagesFor(harnesses)} machines={[out]} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={vi.fn()} edit={edit} />);
      await flush();
    };
    // A new one: Claude Code keeps to the machine's login, Codex gets one of its own.
    await open();
    expect(fault()).toBe('Log in to Claude Code on mac.');
    await choose(document, 'package', 'codex');
    expect(fault()).toBeUndefined();
    // A saved one: what it has, and an edit of its tool sets its login again.
    await open({ ...agent, harness: 'claude', login: 'machine' });
    expect(fault()).toBe('Log in to Claude Code on mac.');
    await click(document.querySelector('[data-access="api"]'));
    expect(fault()).toBeUndefined();
    await click(document.querySelector('[data-access="subscription"]'));
    await choose(document, 'harness', 'codex');
    expect(fault()).toBeUndefined();
    await open({ ...agent, login: 'home' });
    expect(fault()).toBeUndefined();
    // One saved before 0.7.8 never gets a login: its home says whose it uses.
    await open({ ...agent, harness: 'claude' });
    expect(fault()).toBeUndefined();
    await open(personal);
    expect(fault()).toBe('Log in to Codex on mac.');
  });

  it('reads the login its turns use, for each value of login', async () => {
    const claude: SavedAgent = { ...agent, harness: 'claude' };
    const at = (login: string): RunnerInfo => ({ ...machine('mac', []), harnesses: [{ name: 'claude', found: true, login }] });
    // machine: the tool's own login there, and no table of logins of its own.
    expect(signInOf({ ...claude, login: 'machine' }, [], [at('yes')])).toEqual({ ok: true, title: 'Claude Code is logged in on mac' });
    expect(signInOf({ ...claude, login: 'machine' }, [], [at('no')])).toEqual({ ok: false, title: 'Claude Code is not logged in on mac' });
    // home: the one in its home, whatever the machine's own says.
    expect(signInOf({ ...agent, login: 'home' }, [], [mac])).toEqual({ ok: false, title: 'Helper (Codex) is not logged in on mac' });
    // none: a key.
    expect(signInOf({ ...claude, access: 'api', login: 'none' }, [], [at('no')])?.title).toContain('is not set');
    window.history.replaceState(null, '', '/agents#a1');
    const { root, container } = await render(agents([mac], { ...agent, login: 'home' }));
    expect(container.querySelector('.home-logins')).not.toBeNull();
    for (const a of [{ ...claude, login: 'machine' as const }, { ...claude, access: 'api', login: 'none' as const }]) {
      await act(async () => root.render(agents([mac], a)));
      expect(container.querySelector('.info-panel')?.textContent).toContain(agent.name);
      expect(container.querySelector('.info-panel')?.textContent).not.toMatch(/login/i);
    }
  });

  it('lists only the selected machine’s reported homes apart from the personal CLI login', async () => {
    const one = machine('mac', [home, { ...home, agent: 'a2', login: 'yes' }, { ...home, harness: 'claude', login: 'unknown' }]);
    const two = machine('box', [{ ...home, login: 'unknown', reason: 'not_reported' }]);
    // Machines keeps the reported home even if that agent now uses a key.
    const { container } = await render(<MachinesView runners={[one, two, machine('old')]} error={null} agents={[agent, { ...other, access: 'api' }]} />);
    expect(container.querySelector('.rn-harnesses th:nth-child(3)')?.textContent).toBe('Sign-in');
    expect(container.querySelector('.rn-harnesses')?.textContent).toContain('yes');
    // One line an agent: Claude Code's home there is of a tool Helper does not use.
    expect(rows().map((r) => [...r.cells].map((x) => x.textContent!.trim()))).toEqual([['Helper', 'Logged in: no'], ['Writer', 'Logged in: yes']]);
    expect(rows()[0].querySelector('button')?.getAttribute('aria-label')).toBe('Copy login command for Helper (Codex) on mac');
    expect(rows()[1].querySelector('button')?.getAttribute('aria-label')).toBe('Copy login command for Writer (Codex) on mac');
    // The title an agent's page has too.
    expect([...container.querySelectorAll('.info-panel h2')].map((h) => h.textContent)).toContain('Logins');
    expect(container.textContent).not.toContain('Agent homes');
    expect(container.textContent).not.toContain(line);
    await click(container.querySelector('.rn-machines [data-runner="box"]'));
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain('Login not reported yet');
    expect(rows()[0].querySelector('button')).toBeNull();
    await click(container.querySelector('.rn-machines [data-runner="old"]'));
    expect(rows()).toHaveLength(0);
  });

  it('keeps the personal sign-in status, runner quota and first step when a cockpit poll fails', async () => {
    const { container, refresh } = await openLogins('/', signedOut, [personal]);
    const expectSignIn = () => {
      expectPersonalPlan(container);
      expect(container.querySelector('.next-step-text')?.textContent).toContain('Sign in to Codex');
      expect(container.querySelector('.next-step-go')?.textContent).toBe('Machines');
    };
    expectSignIn();
    await refresh();
    expectSignIn();
    await refresh(mac);
    expect(container.querySelector('.row.agent [data-state="needs"]')).toBeNull();
    expect(container.querySelector('.next-step-text')?.textContent).toContain('Start a session');
  });

  it('does not show a runners error on Agents with only personal homes', async () => {
    const { container } = await openLogins('/agents#a2', undefined, [personal, { ...agent, home: undefined }]);
    expect(container.querySelector('.info-panel')?.textContent).toContain(personal.name);
    expect(container.textContent).not.toContain(unavailable);
    expect(container.querySelector('.form-error')).toBeNull();
  });

  it.each<[boolean, Partial<SavedAgent>]>([
    [true, {}],
    [true, { login: 'home' }],
    [false, { login: 'machine' }],
    [false, { access: 'api' }],
    [false, { access: 'api', login: 'none' }],
  ])('shows the runners error (%s) when another agent, whose login the machines report, is %j', async (shown, other) => {
    const { container } = await openLogins('/agents#a2', undefined, [personal, { ...agent, ...other }]);
    expect(container.querySelector('.info-panel')?.textContent).toContain(personal.name);
    expect(container.querySelector('.form-error')?.textContent).toBe(shown ? unavailable : undefined);
  });

  it.each(pages)('never says an agent’s id when its name is empty on %s', async (path) => {
    const write = clipboard();
    const { container } = await openLogins(path, { ...mac, name: '' }, [{ ...agent, name: '  ' }]);
    if (path === '/machines') await click(container.querySelector('.rn-machines [data-runner="mac"]'));
    expect(rows()[0].cells[0].textContent).toContain(path === '/machines' ? 'an agent' : mac.id);
    expect(write).not.toHaveBeenCalled();
    await copyCommand('an agent');
    expect(write.mock.calls).toEqual([[line]]);
  });

  // The report has every tool in every home: without the agent, none is known to be its own.
  it('has one line on /machines for an agent that is not in the list, by name if known, and no command', async () => {
    const report = { ...mac, logins: [home, { ...home, harness: 'claude', login: 'yes' as const }, { ...home, agent: 'a3' }, { ...home, agent: 'a2' }] };
    const names = agentNames([other], new Map([['a3', 'Scout']]), true, { seesAll: true });
    const { container } = await render(<MachinesView runners={[report]} error={null} agents={[other]} names={names} />);
    expect(rows().map((r) => [...r.cells].map((x) => x.textContent!.trim()))).toEqual([
      ['removed agent', 'Login not known'], ['Scout · removed', 'Login not known'], ['Writer', 'Logged in: no'],
    ]);
    expect(rows().map((r) => !!r.querySelector('button'))).toEqual([false, false, true]);
    expect(rows()[0].cells[0].title).toBe('a1');
    expect(container.querySelector('.info-panel')?.textContent).not.toMatch(/\ba[13]\b/);
  });

  it('says of no agent on /machines that it is removed while the agents are not read', async () => {
    const { container } = await render(<MachinesView runners={[mac]} error={null} />);
    expect(container.querySelector('.info-panel')).not.toBeNull();
    expect(rows()).toEqual([]);
    expect(container.querySelector('.info-panel')?.textContent).not.toContain('Logins');
  });

  it.each(pages)('shows the API error instead of an empty machine list when the first read fails on %s', async (path) => {
    const { container, refresh } = await openLogins(path);
    expect(container.querySelector('.form-error')?.textContent).toBe(unavailable);
    expect(container.textContent).not.toContain('no machines reported');
    expect(container.textContent).not.toContain('No machines yet');
    if (path === '/agents#a1') expect(container.querySelector('.info-panel')?.textContent).toContain('Login not known');
    expect(container.querySelector('.home-logins button')).toBeNull();
    await refresh(mac);
    expect(container.textContent).not.toContain(unavailable);
    if (path === '/machines') await click(container.querySelector('.rn-machines [data-runner="mac"]'));
    expect(rows()[0].querySelector('button.copy')).not.toBeNull();
  });

  it('marks the selected machine details as the last read until a refresh succeeds', async () => {
    const { container, refresh } = await openLogins('/machines', signedOut, [agent, personal]);
    await click(container.querySelector('.rn-machines [data-runner="mac"]'));
    const notice = () => container.querySelector('.rn-detail .rn-report-unconfirmed')?.textContent;
    const cli = () => container.querySelector('.rn-harnesses [data-harness="codex"] td:nth-child(3)')?.textContent;
    expect(notice()).toBeUndefined();
    expect(cli()).toBe('no');

    await refresh();
    expect(container.querySelector('.pg-main .form-error')?.textContent).toBe(unavailable);
    expect(container.querySelector('.rn-detail[data-runner="mac"]')).not.toBeNull();
    expect(cli()).toBe('no');
    expect(rows()[0].cells[1].textContent).toBe('Login not known');
    expect(notice()).toBe('Could not refresh machine data. Showing the last successful read.');

    await refresh(mac);
    expect(notice()).toBeUndefined();
    expect(cli()).toBe('yes');
    expect(container.querySelector('.pg-main .form-error')).toBeNull();
  });

  it.each(pages)('keeps rows and statuses but withdraws unconfirmed home sign-ins and commands on %s', async (path) => {
    const write = clipboard();
    const { container, refresh } = await openLogins(path, signedOut, [agent, personal]);
    if (path === '/machines') await click(container.querySelector('.rn-machines [data-runner="mac"]'));
    const expectLastReport = () => {
      expect(rows()).toHaveLength(1);
      if (path === '/machines') {
        expect(rows()[0].cells[0].textContent).toContain(agent.name);
        expect(container.querySelector('.rn-harnesses [data-harness="codex"] td:nth-child(3)')?.textContent).toBe('no');
      } else {
        expect(rows()[0].cells[0].textContent).toBe(mac.name);
        expectPersonalPlan(container);
        for (const scope of ['.row.agent[data-agent="a1"]', '.info-panel']) {
          expect(container.querySelector(`${scope} [data-state="needs"]`)?.getAttribute('aria-label')).toBe('Helper (Codex) is not logged in on mac');
        }
      }
    };
    expectLastReport();
    expect(rows()[0].cells[1].firstElementChild?.textContent).toBe('Logged in: no');
    expect(write).not.toHaveBeenCalled();
    await copyCommand(agent.name);
    expect(write).toHaveBeenCalledWith(line);

    await refresh();
    expect(container.querySelector('.form-error')?.textContent).toBe(unavailable);
    expectLastReport();
    expect(rows()[0].cells[1].textContent).toBe('Login not known');
    expect(container.textContent).not.toContain('no machines reported');
    expect(container.querySelector('.home-logins button')).toBeNull();
    expect(container.textContent).not.toContain(line);

    const replacement = 'new sign-in command';
    await refresh(machine('mac', [{ ...home, line: replacement }]));
    expect(container.textContent).not.toContain(unavailable);
    if (path === '/agents#a1') {
      expect(container.querySelector('.row.agent[data-agent="a1"] [data-state="needs"]')).not.toBeNull();
      expect(container.querySelector('.row.agent[data-agent="a2"] [data-state="needs"]')).toBeNull();
    } else {
      expect(container.querySelector('.rn-harnesses [data-harness="codex"] td:nth-child(3)')?.textContent).toBe('yes');
    }
    expect(rows()[0].cells[1].firstElementChild?.textContent).toBe('Logged in: no');
    await copyCommand(agent.name);
    expect(write.mock.calls).toEqual([[line], [replacement]]);
  });

  it('opens Machines directly, resolves agent names, and updates the selected home in place', async () => {
    window.history.replaceState(null, '', '/machines');
    let runner = mac;
    const { source } = liveReplay([], { listAgents: async () => [agent], listRunners: async () => [runner] });
    const { container } = await render(<App dataSource={source} />);
    await flush();
    await click(container.querySelector('.rn-machines [data-runner="mac"]'));
    expect(rows()[0].cells[0].textContent).toContain(agent.name);
    expect(rows()[0].cells[1].textContent).toContain('Logged in: no');
    runner = machine('mac', [{ ...home, login: 'yes' }]);
    await act(async () => void window.dispatchEvent(new Event('focus')));
    expect(rows()[0].cells[1].textContent).toContain('Logged in: yes');
  });

  it('a tool installed on a machine: its login line comes with the report, and on return to the window', async () => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', '/agents#a1');
    let runner = { ...mac, generation: 1 };
    let saved = { ...agent, cannot_run_on: [{ machine: mac.id, why: 'mac lacks the tool.' }] };
    const { source, push } = liveReplay([], { listAgents: async () => [saved], readRunners: async () => ({ runners: [runner], pending: [], record: null }) });
    const { container } = await render(<App dataSource={source} />);
    const settle = async () => {
      await act(async () => void (await vi.advanceTimersByTimeAsync(SETTLE_MS)));
      await flush();
    };
    await settle();
    expect(container.textContent).toContain('mac lacks the tool.');
    saved = { ...agent, cannot_run_on: [] };
    runner = { ...runner, generation: 2 };
    await act(async () => push(ev({ kind: 'runner.reported', runner: 'mac' })));
    await settle();
    expect(container.textContent).not.toContain('mac lacks the tool.');
    expect(rows()).toHaveLength(1);
    saved = { ...agent, cannot_run_on: [{ machine: mac.id, why: 'mac lost the tool.' }] };
    runner = { ...runner, generation: 3 };
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await settle();
    expect(container.textContent).toContain('mac lost the tool.');
  });

  it('uses the runners response and updates an open agent on a new report and on return from the terminal', async () => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', '/agents#a1');
    let runner = mac;
    const request = vi.fn(async () => new Response(JSON.stringify({ runners: [runner], pending: [] })));
    vi.stubGlobal('fetch', request);
    const api = new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 'test' });
    const { source, push } = liveReplay([], {
      listAgents: async () => [agent],
      readRunners: () => api.readRunners(),
    });
    const subscribe = source.subscribe!;
    source.subscribe = (event, snapshot, state) => {
      state?.(true);
      return subscribe(event, snapshot);
    };
    const { container } = await render(<App dataSource={source} />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(SETTLE_MS)));
    await flush();
    expect(request).toHaveBeenCalledWith('http://cockpit.test/api/v0/runners', expect.anything());
    expect(rows()[0].cells[1].textContent).toContain('Logged in: no');
    expect(container.querySelector('.row.agent [data-state="needs"]')).not.toBeNull();
    runner = machine('mac', [{ ...home, login: 'yes' }]);
    await act(async () => push(ev({ kind: 'runner.reported', runner: 'mac' })));
    await act(async () => void (await vi.advanceTimersByTimeAsync(SETTLE_MS)));
    await flush();
    expect(rows()[0].cells[1].textContent).toContain('yes');
    expect(container.querySelector('.row.agent [data-state="needs"]')).toBeNull();
    // The probe can expire without a runner event while the stream stays up.
    runner = machine('mac', [{ ...home, login: 'unknown', reason: 'stale' }]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(RUNNERS_SLOW_MS)));
    expect(rows()[0].cells[1].textContent).toContain('Login not known: stale');
    runner = machine('mac');
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();
    expect(rows()[0].cells[1].textContent).toBe('Login not reported yet');
  });
});
