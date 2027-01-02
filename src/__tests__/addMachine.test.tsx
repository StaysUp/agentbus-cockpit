// @vitest-environment jsdom
// Add machine (issue 426): a code, one line to run on the machine, and the window
// says by itself when that machine has joined.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AddMachineDialog, CODE_MS, START_MS } from '../components/AddMachineDialog';
import { joinLine, onlyHere } from '../data/joinLine';
import { SETTLE_MS } from '../data/listEvents';
import { LiveDataSource } from '../data/LiveDataSource';
import { AgentsDialog } from '../components/AgentsDialog';
import { NewSessionDialog } from '../components/NewSessionDialog';
import { Harness, RunnerInfo, SavedAgent } from '../types';
import { click, ev, flush, liveReplay, packagesFor, render, unmountAll } from './helpers';

const machine = (id: string, name: string, more: Partial<RunnerInfo> = {}): RunnerInfo => ({
  id, name, role: 'runner', online: true, last_seen: '2026-12-30T10:00:00Z', labels: [], harnesses: [], enrolled: '2026-12-01T10:00:00Z', ...more,
});
const MAC = machine('con_00000000000000aa', 'mac');
const BOX = machine('con_00000000000000bb', 'box');
const FAR = 'https://bus.example.com';
const INSTALL = 'curl -fsSL https://raw.githubusercontent.com/staysup/agentbus/main/install.sh | sh';
// Not a code AgentBus makes: it only stands where one does.
const code = (n: number) => `code-${n}`;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

const box = () => document.querySelector('.add-machine')!;
const lines = () => [...box().querySelectorAll('.am-line code')].map((c) => c.textContent);
const nameField = () => box().querySelector<HTMLInputElement>('input[name="name"]')!;
const setName = async (value: string) => {
  const input = nameField();
  expect(input).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const state = () => box().querySelector('[role="status"]')!.textContent;
const button = (words: string, within: ParentNode = box()) => [...within.querySelectorAll('button')].find((b) => b.textContent === words);

async function open(more: Partial<React.ComponentProps<typeof AddMachineDialog>> = {}) {
  let n = 0;
  const makeCode = vi.fn(async (_?: string) => code(++n));
  const onClose = vi.fn();
  const props = { address: FAR, makeCode, runners: [MAC], onClose, ...more };
  const r = await render(<AddMachineDialog {...props} />);
  await flush();
  const now = async (runners: RunnerInfo[]) => {
    await act(async () => r.root.render(<AddMachineDialog {...props} runners={runners} />));
    await flush();
  };
  return { makeCode, onClose, now };
}

describe('the window', () => {
  it('makes one code and shows the line to run, how long it works, and the line that installs AgentBus below it', async () => {
    const { makeCode } = await open();
    expect(makeCode).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(lines()).toEqual([`AGENTBUS_JOIN_CODE=${code(1)} agentbus join ${FAR}`, INSTALL]);
    expect(box().textContent).toContain('works once, for 10 minutes');
    expect(state()).toBe('Waiting for the machine…');
    // The optional name is first in the keyboard flow, before its command.
    expect(document.activeElement).toBe(nameField());
  });

  it('updates the visible and copied join line as the new machine is named, without making another code', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    const { makeCode, now } = await open();
    expect(nameField().value).toBe('');
    await setName("Oak's VM $(date)");
    const named = "AGENTBUS_JOIN_CODE=code-1 agentbus join " + FAR + " -name='Oak'\\''s VM $(date)'";
    expect(lines()[0]).toBe(named);
    await click(box().querySelector('[aria-label="Copy the line that adds the machine"]'));
    expect(writeText).toHaveBeenCalledWith(named);
    expect(makeCode).toHaveBeenCalledOnce();
    await setName('   ');
    expect(lines()[0]).toBe(`AGENTBUS_JOIN_CODE=${code(1)} agentbus join ${FAR}`);
    await setName('lab VM');
    await click(button('Make a new code'));
    await flush();
    expect(lines()[0]).toBe(`AGENTBUS_JOIN_CODE=${code(2)} agentbus join ${FAR} -name='lab VM'`);
    await now([MAC, { ...BOX, name: 'lab VM' }]);
    expect(state()).toBe('lab VM has joined and is online.');
    await click(button('Add another'));
    await flush();
    expect(nameField().value).toBe('');
    expect(lines()[0]).toBe(`AGENTBUS_JOIN_CODE=${code(3)} agentbus join ${FAR}`);
  });

  it('does not steal focus from the name field when a delayed code arrives', async () => {
    let answer!: (code: string) => void;
    await open({ makeCode: () => new Promise((ok) => { answer = ok; }) });
    nameField().focus();
    await setName('workbench');
    await act(async () => answer(code(1)));
    expect(document.activeElement).toBe(nameField());
    expect(lines()[0]).toContain("-name='workbench'");
  });

  it('a new code is one press away', async () => {
    await open();
    await click(button('Make a new code'));
    await flush();
    expect(lines()[0]).toContain(code(2));
  });

  it('of two codes on their way, the last one asked for is the one shown', async () => {
    const answers: ((c: string) => void)[] = [];
    const { now } = await open({ makeCode: () => new Promise((ok) => answers.push(ok)) });
    // Another person's machine joins before the first code has come.
    await now([MAC, BOX]);
    await click(button('Add another'));
    await act(async () => answers[1]('second'));
    await act(async () => answers[0]('first'));
    expect(lines()[0]).toContain('=second ');
  });

  it('after 10 minutes the line is gone, and a new code brings one back', async () => {
    await open();
    await act(async () => void vi.advanceTimersByTime(CODE_MS - 1));
    expect(lines()).toHaveLength(2);
    await act(async () => void vi.advanceTimersByTime(1));
    expect(lines()).toEqual([INSTALL]);
    expect(box().textContent).toContain('This code has run out.');
    expect(state()).toBe('');
    await click(button('Make a new code'));
    await flush();
    expect(lines()[0]).toContain(code(2));
  });

  it('a refusal is shown in the words of AgentBus, and can be tried again', async () => {
    const makeCode = vi.fn(async () => 'later').mockRejectedValueOnce(new Error('this key may not add a machine'));
    await open({ makeCode });
    expect(box().querySelector('.form-error')!.textContent).toContain('this key may not add a machine');
    expect(state()).toBe('');
    await click(button('Make a new code'));
    await flush();
    expect(box().querySelector('.form-error')).toBeNull();
    expect(lines()[0]).toContain('=later ');
  });

  it('says by itself which machine joined, and then offers Done and another', async () => {
    const { now, makeCode, onClose } = await open();
    await now([MAC, BOX]);
    expect(state()).toBe('box has joined and is online.');
    // The code is used: it is no longer on the screen.
    expect(lines()).toEqual([]);
    expect(document.activeElement).toBe(button('Done'));
    await click(button('Add another'));
    await flush();
    expect(makeCode).toHaveBeenCalledTimes(2);
    expect(state()).toBe('Waiting for the machine…');
    expect(lines()[0]).toContain(code(2));
    await now([MAC, BOX, machine('con_00000000000000cc', 'third')]);
    expect(state()).toBe('third has joined and is online.');
    await click(button('Done'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('says the machine has joined, and that it is online only once it is', async () => {
    const said = { ...BOX, online: false, never_connected: true, not_running: 'box has joined, but its runner is not running. Run on it: `agentbus runner`.' };
    const { now } = await open();
    await now([MAC, said]);
    // It starts a moment after it joins: too early to say that it does not run.
    expect(state()).toBe('box has joined. It is not online yet.');
    await now([MAC, BOX]);
    expect(state()).toBe('box has joined and is online.');
    // Its terminal was closed.
    await now([MAC, { ...said, never_connected: undefined, not_running: 'box was connected and went away. Run on it: `agentbus runner`.' }]);
    expect(state()).toBe('box was connected and went away. Run on it: agentbus runner.');
  });

  it('a machine that was only added stays offline, and after a while the window has what to run on it', async () => {
    const said = { ...BOX, online: false, never_connected: true, not_running: 'box has joined, but its runner is not running. Run on it: `agentbus runner`.' };
    const { now } = await open();
    await now([MAC, said]);
    await act(async () => void vi.advanceTimersByTime(START_MS - 1));
    expect(state()).toBe('box has joined. It is not online yet.');
    await act(async () => void vi.advanceTimersByTime(1));
    expect(state()).toBe('box has joined, but its runner is not running. Run on it: agentbus runner.');
    expect(box().querySelector('.am-state code')!.textContent).toBe('agentbus runner');
    expect(box().querySelector('.am-state .copy')).not.toBeNull();
    // Another one starts its own wait.
    await click(button('Add another'));
    await flush();
    await now([MAC, said, { ...said, id: 'con_00000000000000cc', name: 'third' }]);
    expect(state()).toBe('third has joined. It is not online yet.');
  });

  it('from a service that does not say why, one that stays offline is only not online yet', async () => {
    const { now } = await open();
    await now([MAC, { ...BOX, online: false }]);
    await act(async () => void vi.advanceTimersByTime(START_MS));
    expect(state()).toBe('box has joined. It is not online yet.');
  });

  it('says that the terminal the line runs in has to stay open', async () => {
    await open();
    expect(box().textContent).toContain('Keep that terminal open: closing it disconnects the machine.');
  });

  it('a machine there before is not one that joined, though the list came after the window', async () => {
    const { now } = await open({ runners: undefined });
    await now([MAC]);
    expect(state()).toBe('Waiting for the machine…');
    await now([MAC, BOX]);
    expect(state()).toBe('box has joined and is online.');
  });

  it('a machine AgentBus knows gets a code of its own, and only that machine ends the wait', async () => {
    const gone = { ...BOX, online: false };
    const { now, makeCode } = await open({ machine: gone, runners: [MAC, gone] });
    expect(makeCode).toHaveBeenCalledExactlyOnceWith(BOX.id);
    expect(box().querySelector('.nd-title')!.textContent).toBe('Add box again');
    expect(nameField()).toBeNull();
    expect(lines()[0]).toBe(`AGENTBUS_JOIN_CODE=${code(1)} agentbus join ${FAR}`);
    await now([MAC, gone, machine('con_00000000000000cc', 'third')]);
    expect(state()).toBe('Waiting for the machine…');
    await now([MAC, { ...gone, enrolled: '2026-12-30T10:00:00Z' }]);
    expect(state()).toBe('box has joined. It is not online yet.');
    expect(button('Add another')).toBeUndefined();
  });

  it('warns when no other machine can reach the address, and not otherwise', async () => {
    await open({ address: 'http://127.0.0.1:8787' });
    expect(box().querySelector('.am-here')!.textContent).toContain('Only this computer can reach http://127.0.0.1:8787.');
    unmountAll();
    await open();
    expect(box().querySelector('.am-here')).toBeNull();
  });
});

describe('the line', () => {
  it.each([
    ['http://192.168.1.10:8787', 'http://192.168.1.10:8787'],
    ['https://bus.example.com/team', 'https://bus.example.com/team'],
    ['http://[::1]:8787', "'http://[::1]:8787'"],
    ['http://a.test/$(x)', "'http://a.test/$(x)'"],
    ["http://a.test/'x", `'http://a.test/'\\''x'`],
  ])('%s is one word of the shell', (address, word) => {
    expect(joinLine(address, 'c')).toBe(`AGENTBUS_JOIN_CODE=c agentbus join ${word}`);
  });
  it('keeps each optional machine name a single flag value, even if it looks like another flag', () => {
    expect(joinLine(FAR, 'c', 'lab')).toBe(`AGENTBUS_JOIN_CODE=c agentbus join ${FAR} -name='lab'`);
    expect(joinLine(FAR, 'c', '-add-only')).toBe(`AGENTBUS_JOIN_CODE=c agentbus join ${FAR} -name='-add-only'`);
    expect(joinLine(FAR, 'c', '-code-stdin')).toBe(`AGENTBUS_JOIN_CODE=c agentbus join ${FAR} -name='-code-stdin'`);
    expect(joinLine(FAR, 'c', 'Mac ✓ 日本')).toBe(`AGENTBUS_JOIN_CODE=c agentbus join ${FAR} -name='Mac ✓ 日本'`);
    expect(joinLine(FAR, 'c', '~')).toBe(`AGENTBUS_JOIN_CODE=c agentbus join ${FAR} -name='~'`);
    expect(joinLine(FAR, 'c', '')).toBe(joinLine(FAR, 'c'));
  });
  it.each([
    ['http://localhost:8787', true], ['http://127.0.0.1:8787', true], ['http://[::1]:8787', true],
    ['http://192.168.1.10:8787', false], ['https://127.example.com', false], ['not an address', false],
  ])('%s is only here: %s', (address, here) => expect(onlyHere(address)).toBe(here));
});

describe('in the cockpit', () => {
  const AGENT = { id: 'a_1', name: 'Lead', harness: 'claude', access: 'subscription', mode: 'direct' } as SavedAgent;
  const settle = async () => {
    await act(async () => void (await vi.advanceTimersByTimeAsync(SETTLE_MS)));
    await flush();
  };
  async function cockpit(path: string, first: RunnerInfo[]) {
    window.history.replaceState(null, '', path);
    let runners = first;
    let n = 0;
    const makeJoinCode = vi.fn(async (_?: string) => code(++n));
    const { source, push } = liveReplay([], {
      listAgents: async () => [AGENT],
      readRunners: async () => ({ runners, record: null }),
      makeJoinCode,
      address: FAR,
    });
    const r = await render(<App dataSource={source} />);
    await settle();
    const join = async (m: RunnerInfo[]) => {
      runners = m;
      await act(async () => push(ev({ kind: 'runner.enrolled', runner: m[m.length - 1].id })));
      await settle();
    };
    return { c: r.container, makeJoinCode, join };
  }

  it('New on the Machines page opens it, and the event that a machine joined ends the wait', async () => {
    const { c, join } = await cockpit('/machines', [MAC]);
    await click(c.querySelector('button[aria-label="Add machine"]'));
    await flush();
    expect(lines()[0]).toContain(code(1));
    await join([MAC, BOX]);
    expect(state()).toBe('box has joined and is online.');
    expect(c.querySelector(`[data-runner="${BOX.id}"]`)).not.toBeNull();
  });

  it('with no machine, the Machines page leads to it', async () => {
    const { c } = await cockpit('/machines', []);
    await click(button('Add machine', c.querySelector('.runners-none')!));
    expect(box()).not.toBeNull();
  });

  it("an offline machine's own page makes a code for it; one online has no need", async () => {
    const { c, makeJoinCode } = await cockpit('/machines', [MAC, { ...BOX, online: false }]);
    await click(c.querySelector(`[data-runner="${MAC.id}"]`));
    expect(c.querySelector('.rn-again')).toBeNull();
    await click(c.querySelector(`[data-runner="${BOX.id}"]`));
    await click(c.querySelector('.rn-again button'));
    await flush();
    expect(makeJoinCode).toHaveBeenCalledExactlyOnceWith(BOX.id);
  });

  it('the code is nowhere but in the window: not in the address, the storage or the console', async () => {
    const said = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k));
    const { c } = await cockpit('/machines', [MAC]);
    await click(c.querySelector('button[aria-label="Add machine"]'));
    await flush();
    expect(box().textContent).toContain(code(1));
    const kept = JSON.stringify([window.location.href, window.history.state, { ...localStorage }, { ...sessionStorage }, said.map((s) => s.mock.calls.map(String))]);
    expect(kept).not.toContain(code(1));
    await click(button('Cancel'));
    expect(document.documentElement.outerHTML).not.toContain(code(1));
  });
});

describe('the forms with no machine', () => {
  const found = (on: boolean) => [{ name: 'claude', label: 'Claude Code', found: on, access: [{ kind: 'subscription', label: '', models: [], any_model: true }] }] as unknown as Harness[];
  const AGENT = { id: 'a_1', name: 'Lead', harness: 'claude', access: 'subscription', mode: 'direct' } as SavedAgent;
  const withClaude = { ...BOX, harnesses: [{ name: 'claude', found: true }] } as RunnerInfo;

  it('New session leads to Add machine, and once one is there the agent can be picked', async () => {
    const onAddMachine = vi.fn();
    let here = found(false);
    const props = { loadAgents: async () => [AGENT], loadHarnesses: async () => here, savedAgents: [AGENT], harnessList: here, onStart: async () => undefined, onClose: () => undefined, folders: [] };
    const r = await render(<NewSessionDialog {...props} machines={[]} onAddMachine={onAddMachine} />);
    await flush();
    await click(button('Add machine', r.container));
    expect(onAddMachine).toHaveBeenCalledOnce();
    expect(r.container.querySelector('[name="agent"]')!.textContent).toContain('No agent can start here');
    here = found(true);
    await act(async () => r.root.render(<NewSessionDialog {...props} machines={[withClaude]} />));
    await flush();
    expect(r.container.querySelector('.no-machines')).toBeNull();
    expect(r.container.querySelector('[name="agent"]')!.textContent).toContain('Lead');
  });

  it('the agent form leads to Add machine, and once one is there says nothing of a missing harness', async () => {
    const onAddMachine = vi.fn();
    let here = found(false);
    const packages = packagesFor(here);
    const props = { loadHarnesses: async () => here, ...packages, createAgent: async () => AGENT, updateAgent: async () => AGENT, onClose: () => undefined };
    const r = await render(<AgentsDialog {...props} machines={[]} onAddMachine={onAddMachine} />);
    await flush();
    await click(button('Add machine', r.container));
    expect(onAddMachine).toHaveBeenCalledOnce();
    expect(r.container.querySelector('.ad-from-field')!.textContent).not.toContain('Not installed');
    // Nor of a login, which no machine is there to have.
    expect(r.container.querySelector('.sign-in-fault')).toBeNull();
    here = found(true);
    await act(async () => r.root.render(<AgentsDialog {...props} machines={[withClaude]} />));
    await flush();
    expect(r.container.querySelector('.ad-from-field .no-machines')).toBeNull();
    expect(r.container.querySelector('.ad-from-field .st-needs, .ad-from-field .status')).toBeNull();
  });
});

it('POST /runners/codes names a machine only when it is one AgentBus knows', async () => {
  const fetch = vi.fn(async () => Response.json({ code: 'c' }));
  vi.stubGlobal('fetch', fetch);
  const src = new LiveDataSource({ baseUrl: FAR, token: 't' });
  expect(src.address).toBe(FAR);
  expect(await src.makeJoinCode()).toBe('c');
  await src.makeJoinCode(BOX.id);
  expect(fetch.mock.calls.map((c) => [(c as unknown[])[0], ((c as unknown[])[1] as RequestInit).method, ((c as unknown[])[1] as RequestInit).body])).toEqual([
    [`${FAR}/api/v0/runners/codes`, 'POST', '{}'],
    [`${FAR}/api/v0/runners/codes`, 'POST', JSON.stringify({ machine: BOX.id })],
  ]);
});
