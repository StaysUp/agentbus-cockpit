// @vitest-environment jsdom
// An agent the upgrade to 0.7.6 made: no mode (it works in its workspace's). No
// screen says a mode, the form does not offer one, and a save never sends it.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentsColumn, AgentsPage } from '../components/AgentsColumn';
import { AgentsDialog } from '../components/AgentsDialog';
import { ApiKey, ApiKeysApi, KeyPolicy } from '../data/apiKeys';
import { AgentFields, Harness, SavedAgent } from '../types';
import { click, factsOf, flush, render, unmountAll } from './helpers';

const HARNESSES = [{ name: 'codex', label: 'Codex', found: true, access: [{ kind: 'subscription', models: [] }] } as unknown as Harness];
const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', policy: {}, version: 1, inherits: [] };
const ID = 'key_00000000000000dd';
const UPGRADED = { id: 'codex', name: 'codex (general)', harness: 'codex', access: 'subscription', mode: '', key_id: ID } as SavedAgent;

afterEach(() => unmountAll());

// The form on one agent, with a service that keeps what a PUT leaves out.
async function form(edit: Partial<SavedAgent> = {}, policy: KeyPolicy | undefined = {}, failKey = 0, failAgent = 0, unlisted = false) {
  const at = { agent: { ...UPGRADED, ...edit } as SavedAgent, key: { id: ID, name: 'codex', policy, version: 1, made_by: ROOT.id, inherits: [ROOT.id] } as ApiKey, puts: [] as AgentFields[], lines: [] as KeyPolicy[], closed: false };
  const keys = {
    list: async () => {
      if (unlisted) throw new Error('no answer');
      return [ROOT, { ...at.key }];
    },
    me: async () => ROOT,
    update: async (_id: string, version: number, next: KeyPolicy) => {
      if (failKey-- > 0) throw new Error('no answer');
      at.lines.push(next);
      at.key = { ...at.key, policy: next, version: version + 1 };
      return { ...at.key };
    },
  } as unknown as ApiKeysApi;
  const update = async (_id: string, f: AgentFields) => {
    if (failAgent-- > 0) throw new Error('that name is taken');
    at.puts.push(f);
    at.agent = { ...at.agent, ...f } as SavedAgent;
    return at.agent;
  };
  await render(
    <AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={async () => at.agent} updateAgent={update} onClose={() => (at.closed = true)} edit={at.agent} keys={keys} />,
  );
  for (let i = 0; i < 4; i++) await flush();
  return at;
}
const q = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
const describeIt = (text: string) =>
  act(async () => {
    const el = q<HTMLTextAreaElement>('[name="description"]')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const save = async () => {
  await act(async () => q<HTMLFormElement>('form.agent-form')!.requestSubmit());
  for (let i = 0; i < 8; i++) await flush();
};

describe('an edit of the description alone', () => {
  it.each<[string, Partial<SavedAgent>]>([
    ['no mode', {}],
    ['no mode field at all', { mode: undefined }],
    ['Direct', { mode: 'direct' }],
    ['Copy', { mode: 'copy' }],
  ])('sends no mode, and leaves the key alone: %s', async (_what, edit) => {
    const at = await form(edit, { forbid: [{ action: 'permissions' }] });
    await describeIt('Does the odd jobs');
    await save();
    expect(at.puts).toHaveLength(1);
    expect(at.puts[0].description).toBe('Does the odd jobs');
    expect(at.puts[0]).not.toHaveProperty('mode');
    expect(at.lines).toEqual([]);
    expect(at.agent.mode).toEqual('mode' in edit ? edit.mode : '');
    expect(at.closed).toBe(true);
  });
});

it('Change permissions switched off takes the whole level', async () => {
  const at = await form();
  await click(q('[name="may-permissions"]'));
  await save();
  expect(at.lines).toEqual([{ forbid: [{ action: 'permissions' }] }]);
});

it.each(['', 'direct', 'copy', undefined] as const)('no list or page of agents says a mode: %s', async (mode) => {
  const agent = { ...UPGRADED, mode, model: 'gpt-5' } as SavedAgent;
  const narrow = await render(<AgentsColumn agents={[agent]} foot={{ nav: {} } as never} />);
  expect(narrow.container.querySelector('[data-agent="codex"] .row-line')!.textContent).toBe('Subscription · gpt-5');
  window.history.replaceState(null, '', '/agents#codex');
  const { container } = await render(<AgentsPage agents={[agent]} foot={{ nav: {} } as never} />);
  window.history.replaceState(null, '', '/');
  expect([...container.querySelectorAll('[data-agent="codex"] [data-col]')].map((x) => x.getAttribute('data-col'))).not.toContain('Mode');
  expect(factsOf(container.querySelector('.info-panel')!).has('Mode')).toBe(false);
  for (const c of [narrow.container, container]) expect(c.innerHTML).not.toMatch(/Direct\b|Copy ·|Follows the workspace|>Mode</);
});

it("nothing on an agent's row, hover or page tells whose setup it uses", async () => {
  const seen: string[] = [];
  for (const home of ['person', 'agent'] as const) {
    window.history.replaceState(null, '', '/agents#codex');
    // The same login, so only the home differs.
    const { container } = await render(<AgentsPage agents={[{ ...UPGRADED, mode: 'direct', home, login: 'machine' }]} foot={{ nav: {} } as never} />);
    expect(container.querySelector('.info-panel')).not.toBeNull();
    expect(container.innerHTML).not.toMatch(/setup/i);
    seen.push(container.innerHTML);
    unmountAll();
    window.history.replaceState(null, '', '/');
  }
  expect(seen[0]).toBe(seen[1]);
});

// Shows the key's lines as text, types text there if given, and answers with it.
const shown = () => q<HTMLTextAreaElement>('[name="lines"]')!.value;
const typeLines = async (text: string) => {
  await click(q('[data-view="lines"]'));
  await act(async () => {
    const el = q<HTMLTextAreaElement>('[name="lines"]')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('lines typed', () => {
  it('a switch goes on top of them, and off it they are as typed', async () => {
    await form({}, {});
    await typeLines('{ "forbid": [] }');
    await click(q('[data-view="switches"]'));
    await click(q('[name="may-send"]'));
    await click(q('[data-view="lines"]'));
    expect(JSON.parse(shown())).toEqual({ forbid: [{ action: 'send' }] });
    await click(q('[data-view="switches"]'));
    await click(q('[name="may-send"]'));
    await click(q('[data-view="lines"]'));
    expect(shown()).toBe('{ "forbid": [] }');
  });
});

it('lines that cannot be read: a change of the description alone still saves', async () => {
  const at = await form({ mode: 'direct' }, null as never);
  await describeIt('New words');
  await save();
  expect(at.puts).toHaveLength(1);
});
