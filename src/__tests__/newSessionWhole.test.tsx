// @vitest-environment jsdom
// New session opens whole (issue 296): what the cockpit has read is in its first
// drawing, and reading it again behind the open form changes nothing.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { LiveDataSource } from '../data/LiveDataSource';
import { NewSessionDialog } from '../components/NewSessionDialog';
import { Harness, RunnerInfo, SavedAgent } from '../types';
import { click, flush, folderInput, render, selectIn, unmountAll } from './helpers';
import { openService } from './openService';

const AGENTS = [{ id: 'a_1', name: 'Lead', harness: 'claude', access: 'subscription', mode: 'direct' }] as SavedAgent[];
const HARNESSES = [{ name: 'claude', label: 'Claude Code', found: true, access: [] }] as unknown as Harness[];

// The cockpit on a service whose agents and harnesses can be held back.
async function cockpit(gate: { until?: Promise<void> }, only?: 'harnesses', noHarnesses = false) {
  const svc = openService();
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === '/api/v0/events') return new Response(new ReadableStream({ start(c) { init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError'))); } }));
    const [status, body] = svc.get(url.pathname, url.searchParams);
    return new Response(JSON.stringify(body), { status });
  });
  const src = new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' });
  const reads = { agents: 0, harnesses: 0 };
  Object.assign(src, {
    listAgents: async () => (reads.agents++, only || (await gate.until), AGENTS),
    getHarnesses: async () => (reads.harnesses++, await gate.until, noHarnesses ? Promise.reject(new Error('no')) : HARNESSES),
  });
  const r = await render(<App dataSource={src} />);
  for (let i = 0; i < 5; i++) await flush();
  return { r, reads };
}
const held = () => {
  let open = () => {};
  const until = new Promise<void>((done) => (open = done));
    const letGo = async () => {
    await act(async () => {
      open();
      await until;
    });
    await flush();
  };
  return { until, letGo };
};
const dialog = () => document.querySelector('.session-dialog')!;

describe('New session opens whole', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    unmountAll();
    vi.unstubAllGlobals();
  });

  it('its first drawing has the agent and its line, and the read behind it changes nothing', async () => {
    const gate: { until?: Promise<void> } = {};
    const { r, reads } = await cockpit(gate);
    const again = held();
    gate.until = again.until;
    const before = { ...reads };
    await click(r.container.querySelector('#sessions button.new-session'));
    const first = dialog().innerHTML;
    expect(selectIn(dialog(), 'agent')!.textContent).toContain('Lead');
    expect(dialog().querySelector('.nd-note')!.textContent).toContain('Claude Code');
    expect(dialog().querySelector('.loading')).toBeNull();
    expect(dialog().contains(document.activeElement)).toBe(true);
    await again.letGo();
    expect(reads.agents).toBeGreaterThan(before.agents);
    expect(reads.harnesses).toBeGreaterThan(before.harnesses);
    expect(dialog().innerHTML).toBe(first);
  });

  it('does not wait for the harnesses, and an agent that turns out not installed gives way', async () => {
    const slow = held();
    const { r } = await cockpit({ until: slow.until }, 'harnesses');
    await click(r.container.querySelector('#sessions button.new-session'));
    expect(dialog().querySelector('.loading')).toBeNull();
    expect(selectIn(dialog(), 'agent')!.textContent).toContain('Lead');
    expect(dialog().querySelector('.nd-note')!.textContent).toContain('Claude Code');
    expect(dialog().querySelector<HTMLButtonElement>('.nd-start')!.disabled).toBe(false);
    expect(document.activeElement).toBe(selectIn(dialog(), 'agent'));
    await slow.letGo();
    expect(selectIn(dialog(), 'agent')!.textContent).toContain('Lead');
    unmountAll();
    const gate = held();
    const two = [{ ...AGENTS[0], id: 'a_2', name: 'Cody', harness: 'codex' }, ...AGENTS] as SavedAgent[];
    await render(<NewSessionDialog onStart={async () => {}} onClose={() => {}} folders={[]} machines={[]} savedAgents={two} loadAgents={async () => two} loadHarnesses={async () => (await gate.until, HARNESSES)} />);
    expect(selectIn(dialog(), 'agent')!.textContent).toContain('Cody');
    await gate.letGo();
    expect(selectIn(dialog(), 'agent')!.textContent).toContain('Lead');
  });

  it('before the agents are read it says Loading… alone, then is drawn whole with the focus in it', async () => {
    const slow = held();
    await render(<NewSessionDialog onStart={async () => {}} onClose={() => {}} folders={[]} machines={[]} loadAgents={async () => (await slow.until, AGENTS)} />);
    expect(dialog().querySelector('.loading')).not.toBeNull();
    expect(dialog().querySelector('input, .nd-field')).toBeNull();
    expect(document.activeElement).toBe(dialog()); // not the button behind it
    await slow.letGo();
    expect(dialog().querySelector('.loading')).toBeNull();
    expect(document.activeElement).toBe(selectIn(dialog(), 'agent'));
  });

  it('while the machines are read, their field has its place', async () => {
    const props = { loadAgents: async () => AGENTS, savedAgents: AGENTS, onStart: async () => {}, onClose: () => {}, folders: null };
    const machines = [{ id: 'con_1', name: 'mac', machine: 'con_1', role: 'runner', online: true }] as unknown as RunnerInfo[];
    const r = await render(<NewSessionDialog {...props} machines={null} />);
    const fields = () => [...dialog().querySelectorAll('.nd-field, .nd-folders, label')].length;
    const n = fields();
    expect(selectIn(dialog(), 'machine')!.disabled).toBe(true);
    expect(selectIn(dialog(), 'machine')!.textContent).toContain('Loading');
    // A scratch folder needs no machine named, so it can start already. A typed path
    // is one on a machine, and none is known yet.
    const start = () => dialog().querySelector<HTMLButtonElement>('.nd-start')!;
    expect(start().disabled).toBe(false);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(folderInput(dialog()), '/work');
      folderInput(dialog()).dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(start().disabled).toBe(true);
    await act(async () => r.root.render(<NewSessionDialog {...props} machines={machines} folders={[]} />));
    expect(selectIn(dialog(), 'machine')!.textContent).toContain('mac');
    expect(fields()).toBe(n);
    expect(start().disabled).toBe(false);
  });

  it('a second read that fails leaves the form as it was', async () => {
    const props = { onStart: async () => {}, onClose: () => {}, folders: [], machines: [] };
    const two = [{ ...AGENTS[0], id: 'a_2', name: 'Cody', harness: 'codex' }, ...AGENTS] as SavedAgent[];
    const fails = async () => Promise.reject(new Error(''));
    for (const agentsFail of [false, true]) {
      const gate = held();
      const r = await render(
        <NewSessionDialog {...props} savedAgents={two} harnessList={HARNESSES} loadAgents={async () => (await gate.until, agentsFail ? fails() : two)} loadHarnesses={async () => (await gate.until, fails())} />
      );
      const first = dialog().innerHTML;
      expect(selectIn(dialog(), 'agent')!.textContent).toContain('Lead'); // Cody's harness is not installed
      await gate.letGo();
      expect(dialog().innerHTML).toBe(first);
      r.unmount();
    }
  });

  it('agents that cannot be read: it says so, with the focus in the form', async () => {
    const gate = held();
    await render(<NewSessionDialog onStart={async () => {}} onClose={() => {}} folders={[]} machines={[]} loadAgents={async () => (await gate.until, Promise.reject(new Error('')))} />);
    expect(dialog().querySelector('.loading')).not.toBeNull();
    await gate.letGo();
    expect(dialog().textContent).toContain('The agents could not be read.');
    expect(dialog().contains(document.activeElement) && document.activeElement !== dialog()).toBe(true);
  });

  it('harnesses that cannot be read do not bring Loading… back at each open', async () => {
    const { r } = await cockpit({}, undefined, true);
    await click(r.container.querySelector('#sessions button.new-session'));
    expect(dialog().querySelector('.loading')).toBeNull();
    expect(selectIn(dialog(), 'agent')!.textContent).toContain('Lead');
  });
});
