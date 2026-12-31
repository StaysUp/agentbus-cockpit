// @vitest-environment jsdom
// An agent the upgrade to 0.7.6 made: no mode (it works in its workspace's) and
// box asker (it runs in the box when whoever asks it does). The
// line says both in words, the form offers neither, and a save never sends them.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentsColumn, AgentsPage } from '../components/AgentsColumn';
import { AgentsDialog } from '../components/AgentsDialog';
import { ApiKey, ApiKeysApi, KeyPolicy } from '../data/apiKeys';
import { AgentFields, Harness, SavedAgent } from '../types';
import { click, flush, render, unmountAll } from './helpers';

const HARNESSES = [{ name: 'codex', label: 'Codex', found: true, access: [{ kind: 'subscription', models: [] }] } as unknown as Harness];
const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', policy: {}, version: 1, inherits: [] };
const ID = 'key_00000000000000dd';
const UPGRADED = { id: 'codex', name: 'codex (general)', harness: 'codex', access: 'subscription', mode: '', box: 'asker', key_id: ID } as SavedAgent;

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
    ['box asker and no mode', {}],
    ['no mode field at all', { mode: undefined }],
    ['box asker, Direct', { mode: 'direct' }],
    ['box none, Direct', { mode: 'direct', box: 'none' }],
    ['Copy', { mode: 'copy', box: undefined }],
  ])('sends neither mode nor box, and leaves the key alone: %s', async (_what, edit) => {
    const at = await form(edit, { forbid: [{ action: 'permissions' }] });
    await describeIt('Does the odd jobs');
    await save();
    expect(at.puts).toHaveLength(1);
    expect(at.puts[0].description).toBe('Does the odd jobs');
    expect(at.puts[0]).not.toHaveProperty('mode');
    expect(at.puts[0]).not.toHaveProperty('box');
    expect(at.lines).toEqual([]);
    expect([at.agent.mode, at.agent.box]).toEqual(['mode' in edit ? edit.mode : '', 'box' in edit ? edit.box : 'asker']);
    expect(at.closed).toBe(true);
  });
});

it('Change permissions switched off leaves the box out, so a turn with none still starts', async () => {
  const at = await form();
  await click(q('[name="may-permissions"]'));
  await save();
  expect(at.lines).toEqual([{ forbid: [{ action: 'permissions', except: ['box'] }] }]);
  expect(at.puts[0]).not.toHaveProperty('box');
});

it('the line of an agent says its mode and its box', async () => {
  const line = async (a: Partial<SavedAgent>) => {
    const { container } = await render(<AgentsColumn agents={[{ ...UPGRADED, ...a } as SavedAgent]} foot={{ nav: {} } as never} />);
    const text = container.querySelector('[data-agent="codex"] .row-line')!.textContent;
    unmountAll();
    return text;
  };
  expect(await line({})).toBe('Follows the workspace, box as whoever asks it · Subscription');
  expect(await line({ box: undefined })).toBe('Follows the workspace · Subscription');
  expect(await line({ mode: 'direct', box: 'none' })).toBe('Direct, no box · Subscription');
  expect(await line({ mode: 'copy' })).toBe('Copy · Subscription');
});

it('the Agents page gives the box its own line in the Mode column', async () => {
  const { container } = await render(<AgentsPage agents={[UPGRADED]} foot={{ nav: {} } as never} />);
  const cell = container.querySelector('[data-agent="codex"] [data-col="Mode"]')!;
  expect(cell.querySelector('span')!.innerHTML).toBe('Follows the workspace,<br>box as whoever asks it');
  expect(cell.querySelector('span')!.title).toBe('It has the box only when the agent that asks it has one.');
  unmountAll();
  const none = await render(<AgentsPage agents={[{ ...UPGRADED, box: 'none' }]} foot={{ nav: {} } as never} />);
  expect(none.container.querySelector('[data-col="Mode"] span')!.innerHTML).toBe('Follows the workspace,<br>no box');
});

it("an agent's page says in one plain line what it has that a new one does not get", async () => {
  const setup = async (a: Partial<SavedAgent>) => {
    window.history.replaceState(null, '', '/agents#codex');
    const { container } = await render(<AgentsPage agents={[{ ...UPGRADED, ...a } as SavedAgent]} foot={{ nav: {} } as never} />);
    const pane = container.querySelector('.info-panel')!;
    expect(pane.querySelector('input, select, [role="switch"], [role="radio"]')).toBeNull();
    const said = [...pane.querySelectorAll('.kvs > span')].filter((x) => x.textContent === 'Setup').map((x) => x.nextElementSibling!.textContent);
    unmountAll();
    window.history.replaceState(null, '', '/');
    return said;
  };
  expect(await setup({ mode: 'direct', home: 'person', box: undefined })).toEqual(['Uses your own setup']);
  expect(await setup({ mode: 'direct', home: 'person', box: 'none' })).toEqual(['Uses your own setup, no box']);
  expect(await setup({ home: 'person' })).toEqual(['Uses your own setup, box as whoever asks it']);
  expect(await setup({ mode: 'direct', home: 'agent', box: 'none' })).toEqual(['No box']);
  // A new one.
  expect(await setup({ mode: 'direct', home: 'agent', box: undefined, login: 'home' })).toEqual([]);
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
  const at = await form({ mode: 'direct', box: 'none' }, null as never);
  await describeIt('New words');
  await save();
  expect(at.puts).toHaveLength(1);
});
