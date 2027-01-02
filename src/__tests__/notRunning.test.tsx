// @vitest-environment jsdom
// A machine that does not run (0.8.1): AgentBus says why and what to run on it, and the
// cockpit shows those words where a person needs them, with the command to copy.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { folderRefusal, NewSessionDialog } from '../components/NewSessionDialog';
import { Status } from '../components/Icons';
import { Said } from '../components/Said';
import { Harness, RunnerInfo, SavedAgent } from '../types';
import { click, flush, MachinesView, packagesFor, render, unmountAll } from './helpers';

const RUN = 'agentbus runner -server http://bus.example.com:8787';
const NEVER = `box has joined, but its runner is not running. Run on it: \`${RUN}\`.`;
const AWAY = `mac was connected and went away: its runner has stopped, or cannot reach control. Run on it: \`${RUN}\`.`;
const plain = (s: string) => s.replace(/`/g, '');
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const machine = (name: string, more: Partial<RunnerInfo> = {}): RunnerInfo => ({
  id: `con_${name}`, name, role: 'runner', online: false, last_seen: ago(5), labels: [], harnesses: [], ...more,
});
const BOX = machine('box', { never_connected: true, not_running: NEVER });
const MAC = machine('mac', { not_running: AWAY, reported_at: ago(5), harnesses: [{ name: 'claude', found: true, login: 'yes' }] as RunnerInfo['harnesses'] });
const UP = machine('up', { online: true, last_seen: ago(0) });
const AGENT = { id: 'a_1', name: 'Lead', harness: 'claude', access: 'subscription', mode: 'direct' } as SavedAgent;
const harness = (found: boolean) => [{ name: 'claude', label: 'Claude Code', found, access: [{ kind: 'subscription', label: '', models: [], any_model: true }] }] as unknown as Harness[];

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});
const said = (within: ParentNode = document) => [...within.querySelectorAll('.not-running')].map((n) => n.textContent);

describe('the Machines page', () => {
  const rowLine = (name: string) => document.querySelector(`.rn-machines [data-runner="con_${name}"] .row-line`)?.textContent;
  const reason = (name: string) => document.querySelector(`.rn-machines [data-runner="con_${name}"] .status-why`)?.getAttribute('title');

  it('the row says it in short, and the whole on hover', async () => {
    await render(<MachinesView runners={[BOX, MAC, UP]} error={null} />);
    expect([rowLine('box'), rowLine('mac'), rowLine('up')]).toEqual(['joined, not running', 'went away 5 min ago', undefined]);
    expect([reason('box'), reason('mac'), reason('up')]).toEqual([plain(NEVER), plain(AWAY), undefined]);
  });

  it("the machine's page has the sentence, whose command can be copied, and does not say it was seen when it never was", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await render(<MachinesView runners={[BOX]} error={null} />);
    const page = document.querySelector('.rn-detail')!;
    expect(said(page)).toEqual([plain(NEVER)]);
    expect(page.querySelector('.not-running code')!.textContent).toBe(RUN);
    expect(page.querySelector('.tab-sum')!.textContent).toBe('offline, joined 5 min ago');
    await click(page.querySelector('.not-running .copy'));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(RUN);
  });

  it('a service that does not say it reads as before', async () => {
    await render(<MachinesView runners={[machine('old')]} error={null} />);
    expect([rowLine('old'), reason('old')]).toEqual([undefined, 'Offline, last seen 5 min ago']);
    expect(said()).toEqual([]);
    expect(document.querySelector('.rn-detail .tab-sum')!.textContent).toBe('offline, last seen 5 min ago');
  });

  it('a waiting turn says it too, with its command as code', async () => {
    const turn = { id: 't_1', session: 's1', state: 'submitted', wait_why: NEVER } as never;
    await render(<MachinesView runners={[BOX]} error={null} queue={{ turns: [turn], error: null }} />);
    expect(document.querySelector('[data-turn="t_1"] [data-col="Why it waits"] code')!.textContent).toBe(RUN);
  });
});

describe('New session', () => {
  const form = async (machines: RunnerInfo[], found: boolean, agents = [AGENT]) => {
    const props = { loadAgents: async () => agents, loadHarnesses: async () => harness(found), savedAgents: agents, harnessList: harness(found), onStart: async () => undefined, onClose: () => undefined, folders: [] };
    const r = await render(<NewSessionDialog {...props} machines={machines} />);
    await flush();
    return { c: r.container, now: (m: RunnerInfo[]) => act(async () => r.root.render(<NewSessionDialog {...props} machines={m} />)) };
  };

  it('with no machine online, says of each what to run on it, and nothing of what is not installed', async () => {
    const { c, now } = await form([BOX, MAC], false);
    expect(said(c)).toEqual([plain(NEVER), plain(AWAY)]);
    expect(c.textContent).not.toContain('No machine is online');
    await click(c.querySelector('[name="agent"]'));
    expect(document.querySelector('[role="listbox"]')!.textContent).not.toContain('not installed');
    await now([UP, MAC]);
    expect(said(c)).toEqual([]);
  });

  it('with one online that cannot run any agent, says what the agents lack in the words of AgentBus', async () => {
    const { c } = await form([UP, BOX], false, [{ ...AGENT, ready: false, why: `no connected runner reports claude. ${NEVER}` }]);
    expect(c.querySelector('.form-warn')!.textContent).toContain('no connected runner reports claude. box has joined');
    expect(c.querySelector('.form-warn code')!.textContent).toBe(RUN);
  });

  it('a service that does not say it reads as before', async () => {
    const { c } = await form([machine('old')], true);
    expect(said(c)).toEqual([]);
    expect(c.textContent).toContain('No machine is online. Run agentbus runner on one.');
  });

  it('a typed folder refused for it keeps the words that say what to run', () => {
    expect(folderRefusal(`no machine is online, so the folder cannot be reached. ${NEVER}`)).toBeNull();
    expect(folderRefusal('no machine is online')).toContain('That machine is offline.');
  });
});

describe('New agent', () => {
  const form = async (machines: RunnerInfo[], edit?: SavedAgent) => {
    const r = await render(<AgentsDialog loadHarnesses={async () => harness(false)} {...packagesFor(harness(false))} createAgent={async () => AGENT} updateAgent={async () => AGENT} onClose={() => undefined} machines={machines} edit={edit} />);
    await flush();
    return r.container;
  };
  it.each([['a new one', undefined], ['an edit', AGENT]])('%s: with no machine online, says what to run, and guesses nothing of the harness or its login', async (_, edit) => {
    const c = await form([BOX, MAC], edit);
    expect(said(c)).toEqual([plain(NEVER), plain(AWAY)]);
    expect(c.querySelector('.ad-from-field .status-why, .sign-in-fault')).toBeNull();
  });
  it('a machine online, or a service that does not say it, reads as before', async () => {
    for (const m of [[UP, BOX], [machine('old')]]) {
      const c = await form(m);
      expect(said(c)).toEqual([]);
      expect(c.querySelector('.ad-from-field .status-why')!.getAttribute('title')).toBe('Not installed where AgentBus runs');
      unmountAll();
    }
  });
});

it('the full stop stays with the command, before its copy button', async () => {
  const { container } = await render(<Said text={NEVER} />);
  const after = [...container.querySelector('.said')!.childNodes].slice(1).map((n) => (n instanceof HTMLElement ? n.className || n.tagName : n.textContent));
  expect(after).toEqual(['CODE', '.', 'copy']);
});

it('hover text shows a command without its backticks', async () => {
  await render(<Status state="needs" reason={NEVER} />);
  expect(document.querySelector('.status-why')!.getAttribute('aria-label')).toBe(plain(NEVER));
});
