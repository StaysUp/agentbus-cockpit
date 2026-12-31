// @vitest-environment jsdom
// An agent runs only on some machines, as the service says (cannot_run_on): wherever
// a person picks a machine for an agent, only those are offered.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentsPage } from '../components/AgentsColumn';
import { NewSessionDialog } from '../components/NewSessionDialog';
import { signInOf } from '../components/SignInDot';
import { nextStep } from '../data/nextStep';
import { RunnerInfo, SavedAgent } from '../types';
import { choose, click, folderInput, folderNames, folderRows, openFolders, optionsOf, render, selectIn, unmountAll } from './helpers';

const WHY_MAC = 'Gemini cannot run on mac: its package agy needs Linux, and mac runs macOS. Start a new session on a Linux machine, such as box.';
const WHY_AIR = 'Gemini cannot run on air: its package agy needs Linux, and air runs macOS. Start a new session on a Linux machine, such as box.';
const lead = { id: 'a_1', name: 'Lead', harness: 'claude', access: 'subscription', mode: 'direct' } as SavedAgent;
const gemini = {
  id: 'a_2', name: 'Gemini', harness: 'agy', access: 'subscription', mode: 'direct', home: 'agent', login: 'home',
  cannot_run_on: [{ machine: 'con_mac', why: WHY_MAC }, { machine: 'con_air', why: WHY_AIR }],
} as SavedAgent;
const login = (home: string) => [{ agent: 'a_2', harness: 'agy', home, login: 'no', line: `agy login ${home}` }];
const machine = (name: string, online = true) =>
  ({ id: `con_${name}`, name, machine: `con_${name}`, role: 'runner', online, last_seen: '', labels: [], harnesses: [], logins: login(`/${name}`) }) as unknown as RunnerInfo;
const [mac, air, spare, box] = [machine('mac'), machine('air'), machine('spare', false), machine('box')];
const folders = ['mac', 'box'].map((m) => ({ ref: `fld_${m}`, name: `on-${m}`, machine: `con_${m}` }));

const dialog = () => document.querySelector('.session-dialog')!;
const start = () => dialog().querySelector<HTMLButtonElement>('.nd-start')!;
const offered = async () => (await optionsOf(dialog(), 'machine')).map(([, label]) => label);
const pickedMachine = () => selectIn(dialog(), 'machine')!.textContent;

async function open(first: SavedAgent, machines: RunnerInfo[] | null, more: { savedAgents?: SavedAgent[]; loadAgents?: () => Promise<SavedAgent[]> } = {}) {
  const onStart = vi.fn(async () => {});
  const list = [lead, gemini];
  const form = (m: RunnerInfo[] | null) => (
    <NewSessionDialog loadAgents={async () => list} savedAgents={list} initialAgent={first.id} onStart={onStart} onClose={() => {}} folders={folders} machines={m} {...more} />
  );
  const r = await render(form(machines));
  return { onStart, again: (m: RunnerInfo[]) => act(async () => r.root.render(form(m))) };
}
async function pickFolder(name: string) {
  await openFolders(dialog());
  await click(folderRows().find((o) => o.textContent!.includes(name)));
}

describe('New session and what its agent needs of a machine', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    unmountAll();
    vi.unstubAllGlobals();
  });

  it('offers only machines the agent can run on, and starts on the first online one', async () => {
    const { onStart } = await open(gemini, [mac, spare, box, air]);
    expect(await offered()).toEqual(['spare', 'box']);
    expect(pickedMachine()).toContain('box');
    await pickFolder('on-box');
    await click(start());
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ agent: 'a_2', machine: 'con_box', folder_ref: 'fld_box' }), undefined);
  });

  it('starts on the machine used last only when the agent can run there', async () => {
    localStorage.setItem('agentbus.machine', 'con_air');
    await open(gemini, [mac, box, air]);
    expect(pickedMachine()).toContain('box');
    unmountAll();
    await open(lead, [mac, box, air]);
    expect(pickedMachine()).toContain('air');
    unmountAll();
    localStorage.setItem('agentbus.machine', 'con_two');
    await open(gemini, [mac, box, machine('two')]);
    expect(pickedMachine()).toContain('two');
  });

  it('another agent: the machines and the choice follow, and a folder of the machine let go goes too', async () => {
    await open(lead, [mac, box]);
    expect(await offered()).toEqual(['mac', 'box']);
    await pickFolder('on-mac');
    expect(folderInput(dialog()).value).toBe('on-mac');
    await choose(dialog(), 'agent', 'a_2');
    expect(await offered()).toEqual(['box']);
    expect(pickedMachine()).toContain('box');
    expect(folderInput(dialog()).value).toBe('');
    await openFolders(dialog());
    expect(folderNames()).toEqual(['on-box']);
    // One it can run on too stays, with its folder.
    await click(folderRows()[0]);
    await choose(dialog(), 'agent', 'a_1');
    expect(pickedMachine()).toContain('box');
    expect(folderInput(dialog()).value).toBe('on-box');
  });

  it('a path typed for a machine is let go with it, and one typed before the machines are read stays', async () => {
    const type = async (text: string) => {
      const el = folderInput(dialog());
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    const { again } = await open(lead, null);
    await type('/work');
    await again([mac, box]);
    expect(pickedMachine()).toContain('mac');
    expect(folderInput(dialog()).value).toBe('/work');
    await choose(dialog(), 'agent', 'a_2');
    expect(folderInput(dialog()).value).toBe('');
  });

  it('agents read after the form opened: what they say now holds', async () => {
    const before = { ...gemini, cannot_run_on: undefined };
    await open(gemini, [mac, box], { savedAgents: [lead, before] });
    expect(await offered()).toEqual(['box']);
    expect(pickedMachine()).toContain('box');
  });

  it('a tool installed while the form is open: its machine is offered', async () => {
    const now = [lead, { ...gemini, cannot_run_on: [] }];
    const form = (list: SavedAgent[]) => (
      <NewSessionDialog loadAgents={load} savedAgents={list} initialAgent="a_2" onStart={async () => {}} onClose={() => {}} folders={folders} machines={[mac]} />
    );
    const load = async () => [lead, gemini];
    const r = await render(form([lead, gemini]));
    expect(start().disabled).toBe(true);
    await act(async () => r.root.render(form(now)));
    expect(await offered()).toEqual(['mac']);
    expect(start().disabled).toBe(false);
  });

  it('the picked agent removed while the form is open: another is picked, and one still there stays', async () => {
    const onStart = vi.fn(async () => {});
    const other = { ...lead, id: 'a_3', name: 'Other' };
    const load = async () => [lead, other, gemini];
    const form = (list: SavedAgent[]) => (
      <NewSessionDialog loadAgents={load} savedAgents={list} initialAgent="a_3" onStart={onStart} onClose={() => {}} folders={folders} machines={[box]} />
    );
    const r = await render(form([lead, other, gemini]));
    await act(async () => r.root.render(form([lead, other])));
    expect(selectIn(dialog(), 'agent')!.textContent).toContain('Other');
    await act(async () => r.root.render(form([lead])));
    expect(selectIn(dialog(), 'agent')!.textContent).toContain('Lead');
    await pickFolder('on-box');
    await click(start());
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ agent: 'a_1' }), undefined);
  });

  it('when none can run it, says why in the words of the service, and Start is off', async () => {
    await open(gemini, [mac, air]);
    expect([...dialog().querySelectorAll('.form-warn')].map((n) => n.textContent)).toEqual([WHY_MAC, WHY_AIR]);
    expect(start().disabled).toBe(true);
    expect(selectIn(dialog(), 'machine')!.disabled).toBe(true);
    expect(dialog().textContent).not.toContain('is online');
    await choose(dialog(), 'agent', 'a_1');
    expect(dialog().querySelector('.form-warn')).toBeNull();
    expect(pickedMachine()).toContain('mac');
    expect(start().disabled).toBe(false);
  });

  it('when the one that can is offline, says that, and Start is off', async () => {
    await open(gemini, [mac, spare]);
    expect(dialog().textContent).toContain('No machine this agent can run on is online.');
    expect(start().disabled).toBe(true);
  });

  it('a service that does not say: every machine is offered', async () => {
    const old = { ...gemini, cannot_run_on: undefined };
    await open(gemini, [mac, box], { savedAgents: [old], loadAgents: async () => [old] });
    expect(await offered()).toEqual(['mac', 'box']);
    expect(pickedMachine()).toContain('mac');
    expect(start().disabled).toBe(false);
  });
});

describe('where to log an agent in', () => {
  afterEach(() => {
    unmountAll();
    window.history.replaceState(null, '', '/');
  });
  const logins = async (machines: RunnerInfo[]) => {
    window.history.replaceState(null, '', '/agents#a_2');
    await render(<AgentsPage foot={{ nav: {} }} agents={[gemini]} machines={machines} />);
    return [...document.querySelectorAll('.home-logins tbody tr td:first-child')].map((td) => td.textContent);
  };

  it("an agent's page has a login line only for machines it can run on", async () => {
    expect(await logins([mac, box])).toEqual(['box']);
  });
  it('and says why when there is none', async () => {
    expect(await logins([mac])).toEqual([]);
    expect(document.body.textContent).toContain(WHY_MAC);
    expect(document.body.textContent).not.toContain('no machines reported');
  });
  it('its sign-in mark and the first step name no machine it cannot run on', () => {
    expect(signInOf(gemini, [], [mac, box])?.title).toBe('Gemini (Antigravity) is not logged in on box');
    const off = { ...mac, online: false };
    expect(nextStep([gemini], [], 0, [off, spare])).toEqual({ kind: 'machine-offline', agent: gemini, machines: ['spare'] });
  });
});
