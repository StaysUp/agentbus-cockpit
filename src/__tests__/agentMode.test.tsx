// @vitest-environment jsdom
// An agent's mode. The agent form does not ask for it: a new agent is sent with its
// package's, else Direct, and an edit sends none. The form says where the agent
// works. What the service refuses is shown in its words.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { ConvoColumn } from '../components/ConvoColumn';
import { LiveDataSource } from '../data/LiveDataSource';
import { AgentCreate, AgentPackage } from '../data/packages';
import { createEmptyUsage } from '../data/turns';
import { AgentFields, Harness, SavedAgent, SessionDetail } from '../types';
import { choose, flush, render, unmountAll } from './helpers';

const HARNESSES: Harness[] = [
  { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [{ kind: 'subscription', label: 'Claude subscription', models: ['opus'], any_model: true }] } as Harness,
];
const AGENT = { id: 'ag_b', name: 'Builder', harness: 'claude', access: 'subscription', mode: 'copy' } as SavedAgent;

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

const dialog = (p: { pkg?: AgentPackage; edit?: SavedAgent; createAgent?: (f: AgentCreate) => Promise<SavedAgent>; updateAgent?: (id: string, f: AgentFields) => Promise<SavedAgent> }) =>
  render(
    <AgentsDialog
      loadHarnesses={async () => HARNESSES}
      createAgent={p.createAgent ?? vi.fn()}
      updateAgent={p.updateAgent ?? vi.fn()}
      onClose={() => undefined}
      edit={p.edit}
      loadPackages={p.pkg && (async () => [p.pkg!])}
      readPackage={p.pkg && (async () => p.pkg!)}
    />
  );
const submit = async () =>
  act(async () => {
    document.querySelector('.agent-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

const PACKAGE = (mode?: string): AgentPackage => ({ kind: 'agent', package: 'worker', version: 1, title: 'Worker', spec: { name: 'Worker', harness: 'claude', access: 'subscription', mode } });
const noMode = () => {
  const form = document.querySelector('.agent-form')!;
  expect(form.querySelector('.ad-setup')).not.toBeNull();
  expect(form.querySelector('[data-mode], [aria-label="Mode"]')).toBeNull();
  expect([...form.querySelectorAll('.ad-setup *')].map((x) => x.textContent)).not.toContain('Mode');
};

describe('the agent form asks for no mode', () => {
  it('a new agent is sent as Direct', async () => {
    const createAgent = vi.fn(async (f: AgentCreate) => ({ ...f, id: 'ag_new' }) as SavedAgent);
    await dialog({ createAgent });
    await flush();
    noMode();
    await submit();
    expect(createAgent).toHaveBeenCalledTimes(1);
    expect(createAgent.mock.calls[0][0].mode).toBe('direct');
  });

  // A word that is no mode goes as it is, and the service refuses it.
  it.each([['copy', 'copy'], ['direct', 'direct'], ['sandbox', 'sandbox'], [undefined, 'direct']])("one from a package is sent with the package's own: %s", async (mode, want) => {
    const createAgent = vi.fn(async (f: AgentCreate) => ({ ...f, id: 'ag_new' }) as SavedAgent);
    await dialog({ createAgent, pkg: PACKAGE(mode) });
    await flush();
    await choose(document, 'from', 'package:worker');
    await flush();
    noMode();
    expect(!!document.querySelector('.agent-form [name="box"]')).toBe(want !== 'copy');
    await submit();
    expect(createAgent.mock.calls[0][0]).toMatchObject({ from: { package: 'worker' }, mode: want });
  });

  it('back on a harness it is Direct again', async () => {
    const createAgent = vi.fn(async (f: AgentCreate) => ({ ...f, id: 'ag_new' }) as SavedAgent);
    await dialog({ createAgent, pkg: PACKAGE('copy') });
    await flush();
    await choose(document, 'from', 'package:worker');
    await flush();
    await choose(document, 'from', 'harness:claude');
    await submit();
    expect(createAgent.mock.calls[0][0].mode).toBe('direct');
  });

  it.each(['copy', 'direct', 'sandbox', '', undefined])('an edit sends none, so the agent keeps its own: %s', async (mode) => {
    const updateAgent = vi.fn(async (_id: string, f: AgentFields) => ({ ...f, id: 'ag_b' }) as SavedAgent);
    await dialog({ edit: { ...AGENT, mode } as SavedAgent, updateAgent });
    await flush();
    noMode();
    await submit();
    expect(updateAgent).toHaveBeenCalledTimes(1);
    expect(updateAgent.mock.calls[0][1]).not.toHaveProperty('mode');
  });
});

describe('the form says where the agent works', () => {
  const said = () => document.querySelector('.ad-setup .ad-mode')?.textContent;
  const HERE = 'It works in the folder itself, so its edits land there at once.';

  it('a new agent, and a saved Direct one: in the folder itself', async () => {
    await dialog({});
    await flush();
    expect(said()).toBe(HERE);
    unmountAll();
    await dialog({ edit: { ...AGENT, mode: 'direct' } });
    await flush();
    expect(said()).toBe(HERE);
  });

  it('one that is not Direct: nothing, and a refusal of its package is the service’s own', async () => {
    await dialog({ edit: AGENT });
    await flush();
    expect(said()).toBeUndefined();
    unmountAll();
    const words = 'Copy is retired, so no agent is made or changed to mode copy, and nothing was saved.';
    await dialog({ pkg: PACKAGE('copy'), createAgent: async () => Promise.reject(Object.assign(new Error(words), { status: 400 })) });
    await flush();
    await choose(document, 'from', 'package:worker');
    await flush();
    expect(document.querySelector('.ad-setup .notice, .ad-setup .form-warn')).toBeNull();
    await submit();
    expect(document.querySelector('.agent-form .form-error')?.textContent).toContain(words);
  });
});

describe('the mode is sent', () => {
  it('a 400 on save shows the API’s text where save errors show, and the dialog stays open', async () => {
    const said = 'mode must be direct or copy';
    const onClose = vi.fn();
    const createAgent = vi.fn(async () => {
      throw Object.assign(new Error(said), { status: 400 });
    });
    const r = await render(
      <AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={createAgent} updateAgent={vi.fn()} onClose={onClose} />
    );
    await flush();
    await submit();
    expect(document.querySelector('.agent-form .form-error')?.textContent).toContain(said);
    expect(onClose).not.toHaveBeenCalled();
    r.unmount();
  });

  it('the live source sends mode in the body', async () => {
    const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const path = new URL(input).pathname;
        calls.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : {} });
        return new Response(JSON.stringify({ id: 'ag_b', name: 'Builder', harness: 'claude', access: 'subscription', mode: 'copy' }));
      })
    );
    const s = new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' });
    await s.createAgent({ name: 'Builder', harness: 'claude', access: 'subscription', mode: 'copy' });
    await s.updateAgent('ag_b', { name: 'Builder', harness: 'claude', access: 'subscription', mode: 'direct' });
    expect(calls.filter((c) => c.method !== 'GET').map((c) => [c.method, c.path, c.body.mode])).toEqual([
      ['POST', '/api/v0/agents', 'copy'],
      ['PUT', '/api/v0/agents/ag_b', 'direct'],
    ]);
  });
});

describe('a turn its agent’s mode refuses', () => {
  const REFUSAL = 'the session runs in direct mode, more room than its agent Builder may have (copy)';
  const session = { id: 'p', title: 'p', agent: 'claude', agent_id: 'ag_b', mode: 'direct', turns: 0, turnsList: [], usage: createEmptyUsage() } as unknown as SessionDetail;
  const refuse = (status: number) => async () => {
    throw Object.assign(new Error(REFUSAL), { status });
  };
  const send = async (r: { container: HTMLElement }) => {
    const box = r.container.querySelector('#input') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'build it');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (r.container.querySelector('#c-reply button.go') as HTMLButtonElement).click());
    await flush();
  };

  it.each([400, 409, 410])('%i shows the API’s text where send errors show, with Edit and Dismiss only', async (status) => {
    const r = await render(<ConvoColumn session={session} resumable selectedTurn={null} onSelectTurn={() => {}} agents={[AGENT]} onSend={refuse(status)} />);
    await send(r);
    const foot = r.container.querySelector('.tb.pending.failed .tb-foot')!;
    expect(foot.textContent).toContain(REFUSAL);
    expect([...foot.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Edit', 'Dismiss']);
    r.unmount();
  });
});
