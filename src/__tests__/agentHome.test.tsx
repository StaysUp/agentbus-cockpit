// @vitest-environment jsdom
// The agent's home (0.7.1): a saved agent has home, person (the default) or
// agent. The form has one line, "Setup: Mine / The agent's own", sent on
// create only. On edit it is read-only: the service refuses a PUT that
// changes it (400, agents.HomeFixed) and a value that names neither (400,
// agents.BadHome). GET /api/v0/agents returns home on every agent; one from
// an older service without the field reads as person.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { LiveDataSource } from '../data/LiveDataSource';
import { agentHome } from '../data/agentHome';
import { AgentCreate } from '../data/packages';
import { AgentFields, Harness, SavedAgent } from '../types';
import { click, flush, openMore, render, unmountAll } from './helpers';

const HARNESSES: Harness[] = [
  { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [{ kind: 'subscription', label: 'Claude subscription', models: ['opus'], any_model: true }] } as Harness,
];
// An agent as GET /api/v0/agents answers it from 0.7.1.
const OWN = { id: 'ag_own', name: 'Helper', harness: 'claude', access: 'subscription', mode: 'copy', home: 'agent' } as SavedAgent;

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

const dialog = (p: { edit?: SavedAgent; createAgent?: (f: AgentCreate) => Promise<SavedAgent>; updateAgent?: (id: string, f: AgentFields) => Promise<SavedAgent> }) =>
  render(
    <AgentsDialog
      loadHarnesses={async () => HARNESSES}
      createAgent={p.createAgent ?? vi.fn()}
      updateAgent={p.updateAgent ?? vi.fn()}
      onClose={() => undefined}
      edit={p.edit}
    />
  );
const options = () => [...document.querySelectorAll<HTMLButtonElement>('.agent-form [data-home]')];
const picked = () => document.querySelector('.agent-form [data-home][aria-checked="true"]')?.getAttribute('data-home');
const submit = async () =>
  act(async () => {
    document.querySelector('.agent-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

describe('the agent form’s Setup', () => {
  it('a new agent: one Setup line, Mine or The agent’s own, Mine picked', async () => {
    await dialog({});
    await flush();
    await openMore();
    expect(options().map((b) => [b.getAttribute('data-home'), b.textContent, b.disabled])).toEqual([
      ['person', 'Mine', false],
      ['agent', "The agent's own", false],
    ]);
    expect(picked()).toBe('person');
  });

  it('sends home on create: person untouched, agent when picked', async () => {
    for (const pick of [null, 'agent']) {
      const createAgent = vi.fn(async (f: AgentCreate) => ({ ...f, id: 'ag_new' }) as SavedAgent);
      const r = await dialog({ createAgent });
      await flush();
      await openMore();
      if (pick) await click(document.querySelector(`.agent-form [data-home="${pick}"]`));
      await submit();
      expect(createAgent.mock.calls[0][0].home).toBe(pick ?? 'person');
      r.unmount();
    }
  });

  it('on edit it shows the saved home, read-only, and PUT carries no home', async () => {
    const updateAgent = vi.fn(async (_id: string, f: AgentFields) => ({ ...f, id: OWN.id }) as SavedAgent);
    await dialog({ edit: OWN, updateAgent });
    await flush();
    await openMore();
    expect(picked()).toBe('agent');
    expect(options().every((b) => b.disabled)).toBe(true);
    await submit();
    expect(updateAgent).toHaveBeenCalledTimes(1);
    expect('home' in updateAgent.mock.calls[0][1]).toBe(false);
  });

  it('an agent from a service without home opens on Mine', async () => {
    const { home: _h, ...old } = OWN;
    await dialog({ edit: old as SavedAgent });
    await flush();
    await openMore();
    expect(picked()).toBe('person');
  });

  it('a 400 on create shows the API’s words', async () => {
    const said = 'home must be person or agent';
    const createAgent = vi.fn(async () => {
      throw Object.assign(new Error(said), { status: 400 });
    });
    await dialog({ createAgent });
    await flush();
    await openMore();
    await submit();
    expect(document.querySelector('.agent-form .form-error')?.textContent).toContain(said);
  });
});

describe('home from the API', () => {
  it('reads person when absent or unknown, agent only when it says agent', () => {
    expect(agentHome(OWN)).toBe('agent');
    expect(agentHome({ ...OWN, home: 'person' })).toBe('person');
    expect(agentHome({ ...OWN, home: undefined })).toBe('person');
    expect(agentHome({ ...OWN, home: 'other' } as unknown as SavedAgent)).toBe('person');
  });

  it('the live source sends home on POST, none on PUT, and lists it', async () => {
    const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const path = new URL(input).pathname;
        calls.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : {} });
        if ((init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify({ agents: [OWN, { ...OWN, id: 'ag_old', home: undefined }] }));
        return new Response(JSON.stringify(OWN));
      })
    );
    const s = new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' });
    const listed = await s.listAgents();
    expect(listed.map(agentHome)).toEqual(['agent', 'person']);
    const updateAgent = vi.fn((id: string, f: AgentFields) => s.updateAgent(id, f));
    const createAgent = vi.fn((f: AgentCreate) => s.createAgent(f));
    const r = await dialog({ createAgent });
    await flush();
    await openMore();
    await click(document.querySelector('.agent-form [data-home="agent"]'));
    await submit();
    r.unmount();
    await dialog({ edit: OWN, updateAgent });
    await flush();
    await openMore();
    await submit();
    const post = calls.find((c) => c.method === 'POST')!;
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(post.path).toBe('/api/v0/agents');
    expect(post.body.home).toBe('agent');
    expect(put.path).toBe('/api/v0/agents/ag_own');
    expect('home' in put.body).toBe(false);
  });
});
