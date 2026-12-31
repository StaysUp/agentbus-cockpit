// @vitest-environment jsdom
// The New agent form as a person walks it (0.7.5): the name follows the package alone, a
// choice changes nothing above it, help is on hover, another package takes back only
// what the last one filled in, and a missing model key is saved where Access asks for it,
// by the same field as on the Models page.
import { act, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { ApiKeysPage } from '../components/ApiKeys';
import { ModelsPage } from '../components/ModelsPage';
import { ApiKey, ApiKeysApi } from '../data/apiKeys';
import { AgentPackage } from '../data/packages';
import { Harness, SavedAgent, SecretStatus } from '../types';
import { choose, click, flush, flushTurns, render, unmountAll } from './helpers';

const own = (models: string[]) => [
  { kind: 'subscription', label: 'Subscription', models, any_model: true },
  { kind: 'openrouter', label: 'OpenRouter key', models: ['x/first'], any_model: true },
];
const HARNESSES = [
  { name: 'claude', label: 'Claude Code', found: true, access: [...own(['opus', 'sonnet']), { kind: 'api', label: 'API key', models: [], any_model: true, key_name: 'anthropic' }] },
  { name: 'codex', label: 'Codex', found: true, access: [...own(['gpt-5.6']), { kind: 'api', label: 'API key', models: [], any_model: true, key_name: 'openai' }] },
] as unknown as Harness[];
const REVIEWER: AgentPackage = {
  kind: 'agent', package: 'reviewer', version: 1, title: 'Reviewer',
  inputs: { properties: { harness: { description: 'The program it runs on.', enum: ['claude', 'codex'], default: 'claude' } } },
  needs: { policy: { forbid: [{ action: 'send' }] } },
  spec: { name: 'reviewer-agent', harness: '$inputs.harness', access: 'subscription', model: 'sonnet', mode: 'copy', description: 'Reads a change.' },
};
const NOTES: AgentPackage = { kind: 'agent', package: 'notes', version: 1, title: 'Release notes', spec: { harness: 'claude', access: 'subscription', model: 'opus', mode: 'direct', description: 'Writes notes.' } };
const DIRECT_REVIEWER: AgentPackage = { ...REVIEWER, spec: { ...REVIEWER.spec, mode: 'direct' } };
const general = (name: string): AgentPackage => ({ kind: 'agent', package: name, version: 1, title: name, spec: { name, harness: name, access: 'subscription', mode: 'direct' } });
const DIRECT = async (n: string) => (n === 'reviewer' ? DIRECT_REVIEWER : general(n));
const PACKAGES = [REVIEWER, NOTES, general('claude'), general('codex')];

const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', policy: {}, version: 1, inherits: [] };
const KEYS = { list: async () => [ROOT], me: async () => ROOT, create: vi.fn(), update: vi.fn(), made: vi.fn(), revoke: vi.fn() } as unknown as ApiKeysApi;

afterEach(() => {
  unmountAll();
  window.history.replaceState(null, '', '/');
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(`.agent-form ${sel}`);
const value = (name: string) => q<HTMLInputElement>(`[name="${name}"]`)!.value;
const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const field = (name: string) => q<HTMLInputElement>(`[name="${name}"]`)!;
const picked = (key: string) => q(`[data-${key}][aria-checked="true"]`)?.getAttribute(`data-${key}`);
const submit = async () => {
  await act(async () => q<HTMLFormElement>('.ad-save')!.closest('form')!.requestSubmit());
  await flushTurns(3);
};

async function form(p: Partial<ComponentProps<typeof AgentsDialog>> = {}) {
  const create = vi.fn(async (f: object) => ({ ...f, id: 'a_new' }) as SavedAgent);
  const props = {
    loadHarnesses: async () => HARNESSES, createAgent: create, updateAgent: vi.fn(), onClose: vi.fn(), keys: KEYS,
    loadPackages: async () => PACKAGES, readPackage: async (n: string) => PACKAGES.find((x) => x.package === n)!, ...p,
  };
  const r = await render(<AgentsDialog {...props} />);
  await flushTurns(4);
  return { create, again: (more: typeof p) => act(async () => r.root.render(<AgentsDialog {...props} {...more} />)) };
}

describe('the name', () => {
  it("is the package's own, and nothing else changes it", async () => {
    await form();
    expect(value('name')).toBe('claude');
    await type(field('model'), 'sonnet');
    await click(q('[data-access="openrouter"]'));
    expect(value('name')).toBe('claude');
    await choose(document, 'package', 'reviewer');
    expect(value('name')).toBe('reviewer-agent');
    await choose(document, 'input-harness', 'codex');
    expect(value('name')).toBe('reviewer-agent');
    await choose(document, 'package', 'codex');
    expect(value('name')).toBe('codex');
  });

  it('stays as typed, and emptied by hand stays empty, so Create asks for one', async () => {
    const { create } = await form();
    await type(field('name'), 'Mine');
    await choose(document, 'package', 'reviewer');
    expect(value('name')).toBe('Mine');
    await type(field('name'), '');
    await choose(document, 'package', 'codex');
    expect(value('name')).toBe('');
    await submit();
    expect(create).not.toHaveBeenCalled();
    expect(q('.nd-foot .form-error')!.textContent).toBe('Give the agent a name.');
  });

  it("the package's own is selected on focus, to type over; a typed one is not", async () => {
    await form();
    const el = field('name');
    const marked = () => el.value.slice(el.selectionStart!, el.selectionEnd!);
    await act(async () => el.focus());
    expect(marked()).toBe('claude');
    await type(el, 'Lead');
    await act(async () => { el.blur(); el.setSelectionRange(4, 4); el.focus(); });
    expect(marked()).toBe('');
  });

  it('is a free one when a saved agent has it, in any capitals', async () => {
    const agents = [{ name: 'Claude' }, { name: 'claude 2' }, { name: 'Reviewer-agent' }] as SavedAgent[];
    const { create } = await form({ agents });
    expect(value('name')).toBe('claude 3');
    await choose(document, 'package', 'reviewer');
    expect(value('name')).toBe('reviewer-agent 2');
    await submit();
    expect(create.mock.calls[0][0]).toEqual({ from: { package: 'reviewer' }, name: 'reviewer-agent 2' });
  });

  it('holds still while a save is in flight, though the new agent is listed already', async () => {
    const { again } = await form({ createAgent: () => new Promise(() => undefined) });
    await submit();
    await again({ createAgent: () => new Promise(() => undefined), agents: [{ name: 'claude' }] as SavedAgent[] });
    expect(value('name')).toBe('claude');
  });
});

describe('the help', () => {
  const title = (el: Element | null) => el?.getAttribute('title') ?? null;
  const described = (sel: string) => q(sel)!.getAttribute('aria-description');

  it('is on a control that is clear from itself, and on a label only where that is not enough', async () => {
    await form({ readPackage: DIRECT });
    await choose(document, 'package', 'reviewer');
    const labels = [...document.querySelectorAll('.agent-form .ad-set span[title]')].filter((x) => !x.matches('.nd-seg'));
    expect(labels.map((l) => l.textContent)).toEqual(['harness (optional)', 'Name', 'Model (optional)', 'Its key may']);
    // Every choice says itself: each option its own, or the group for all.
    const options = [...document.querySelectorAll('.agent-form [role="radio"]')];
    expect(options.length).toBeGreaterThan(4);
    for (const o of options) expect(title(o) ?? title(o.parentElement), o.textContent!).toBeTruthy();
    const switches = [...document.querySelectorAll('.agent-form [role="switch"]')];
    expect(switches).toHaveLength(4);
    for (const s of switches) expect(title(s)!.length).toBeGreaterThan(20);
    // An input's help is its placeholder.
    for (const name of ['name', 'model', 'description']) expect((field(name) as HTMLInputElement).placeholder, name).toBeTruthy();
  });

  it('is said once: no text twice, none in sight, and no line or icon', async () => {
    await form();
    await choose(document, 'package', 'reviewer');
    const said = [...document.querySelectorAll('.agent-form [title]')].map((x) => title(x)!);
    expect(new Set(said).size).toBe(said.length);
    for (const t of said) expect(document.querySelector('.agent-form')!.textContent).not.toContain(t);
    expect([...document.querySelectorAll('.act-info, .ad-set .nd-note, .ad-set .form-warn, .ad-set .form-error')]).toEqual([]);
  });

  it('is all in the description of its control, for a screen reader', async () => {
    await form();
    await choose(document, 'package', 'reviewer');
    expect(described('[name="input-harness"]')).toBe('The program it runs on.');
    expect(described('[name="name"]')).toBe("What the agent is called. It is the package's until you type one.");
    expect(described('[aria-label="Access"]')).toContain('How it reaches its model');
    expect(described('[name="model"]')).toContain('type a model id');
    expect(described('.may-list')).toContain('What its key allows');
  });

  it('on edit says nothing that is true of a new agent alone', async () => {
    await form({ edit: { id: 'a_1', name: 'Rex', harness: 'claude', access: 'subscription', mode: 'direct', home: 'agent' } as SavedAgent });
    expect(document.querySelector('.agent-form')!.outerHTML).not.toContain('until you type one');
    expect(title(q('[name="harness"]'))).toBe('The tool that runs the agent.');
    expect(described('[name="harness"]')).toBe('The tool that runs the agent.');
  });
});

describe('Setup', () => {
  it.each([undefined, { id: 'a_1', name: 'Rex', harness: 'claude', access: 'subscription', mode: 'direct' } as SavedAgent])(
    'holds where it works and nothing to choose, between Description and the key: %#',
    async (edit) => {
      await form(edit && { edit: { ...edit, key_id: ROOT.id } });
      const setup = q('[role="group"][aria-label="Setup"]')!;
      expect(setup.previousElementSibling!.querySelector('[name="description"]')).not.toBeNull();
      expect(setup.nextElementSibling!.classList).toContain('agent-key');
      expect([...setup.children].map((x) => x.textContent)).toEqual(['Setup', 'It works in the folder itself, so its edits land there at once.']);
      expect(setup.querySelector('button, input, select, [role]')).toBeNull();
    },
  );
});

describe('a choice', () => {
  // Everything above a control: each field before its own, and its own up to it.
  const above = (el: Element) => {
    const all = [...document.querySelectorAll('.agent-form .ad-set *')];
    return all.slice(0, all.findIndex((x) => x === el)).filter((x) => !x.contains(el))
      .map((x) => [x.outerHTML, (x as HTMLInputElement).value]);
  };

  it.each([
    ['access', '[data-access="api"]'], ['access', '[data-access="openrouter"]'], ['switch', '[name="may-write"]'], ['view', '[data-view="lines"]'],
  ])('of %s changes nothing above it: %s', async (_what, sel) => {
    await form({ readPackage: DIRECT, secrets: [], saveSecret: { put: vi.fn(), onSaved: vi.fn(), onStale: vi.fn() } });
    await choose(document, 'package', 'reviewer');
    // The group itself is where the choice is made; what is above it stays.
    const at = q(sel)!.closest('[role="radiogroup"], [role="switch"]')!;
    const before = above(at);
    const now = document.querySelector('.agent-form')!.innerHTML;
    await click(q(sel));
    await flush();
    expect(document.querySelector('.agent-form')!.innerHTML).not.toBe(now);
    expect(above(at)).toEqual(before);
  });
});

describe('another package', () => {
  it("takes back all the last one filled in, its key's lines too", async () => {
    const { create } = await form();
    await choose(document, 'package', 'reviewer');
    expect([value('model'), value('description')]).toEqual(['sonnet', 'Reads a change.']);
    expect(q('[name="may-send"]')!.getAttribute('aria-checked')).toBe('false');
    await choose(document, 'package', 'codex');
    expect([value('model'), value('description')]).toEqual(['', '']);
    expect(q('[name="may-send"]')!.getAttribute('aria-checked')).toBe('true');
    await submit();
    expect(create.mock.calls[0][0]).toEqual({ from: { package: 'codex' } });
  });

  it('keeps each field the person set, and fills the others from the new one', async () => {
    await form();
    await choose(document, 'package', 'reviewer');
    await type(field('description'), 'My own words.');
    await choose(document, 'package', 'notes');
    expect([value('model'), value('description')]).toEqual(['opus', 'My own words.']);
    await type(field('model'), 'typed-one');
    await choose(document, 'package', 'claude');
    expect([value('model'), value('description')]).toEqual(['typed-one', 'My own words.']);
    // A model of Claude's own is none of Codex's. The next package may fill it again.
    await choose(document, 'package', 'codex');
    expect(value('model')).toBe('');
    await choose(document, 'package', 'reviewer');
    expect(value('model')).toBe('sonnet');
  });

  it('a field put back as it was is not one the person set', async () => {
    await form();
    await type(field('description'), 'Mine.');
    await type(field('description'), '');
    await type(field('model'), 'x');
    await type(field('model'), '');
    await choose(document, 'package', 'reviewer');
    expect([value('model'), value('description')]).toEqual(['sonnet', 'Reads a change.']);
  });

  it('keeps the access the person chose where the new harness has it', async () => {
    const { create } = await form();
    await choose(document, 'package', 'reviewer');
    await choose(document, 'input-harness', 'codex');
    await click(q('[data-access="openrouter"]'));
    expect([picked('access'), value('model')]).toEqual(['openrouter', 'x/first']);
    await choose(document, 'package', 'claude');
    expect(picked('access')).toBe('openrouter');
    // Back on the package's own access, its own model is back, and neither is sent.
    await choose(document, 'package', 'notes');
    await click(q('[data-access="subscription"]'));
    expect(value('model')).toBe('opus');
    await submit();
    expect(create.mock.calls[0][0]).toEqual({ from: { package: 'notes' } });
  });

  it('has its own inputs: what was typed for the last one goes', async () => {
    const { create } = await form();
    await choose(document, 'package', 'reviewer');
    await choose(document, 'input-harness', 'codex');
    await choose(document, 'package', 'notes');
    expect(q('[name^="input-"]')).toBeNull();
    await choose(document, 'package', 'reviewer');
    expect(q('[name="input-harness"]')!.textContent).toBe('claude');
    await submit();
    expect(create.mock.calls[0][0]).toEqual({ from: { package: 'reviewer' } });
  });
});

describe('Antigravity', () => {
  const access = [{ kind: 'subscription', label: 'Subscription', models: [], any_model: true }];
  const TOOLS = ['agy', 'claude', 'codex'].map((name) => ({ name, label: { agy: 'Antigravity', claude: 'Claude Code', codex: 'Codex' }[name], found: true, access }) as unknown as Harness);
  const AGY: AgentPackage = { kind: 'agent', package: 'agy', version: 3, title: 'Antigravity', spec: { name: 'agy', harness: 'agy', access: 'subscription', mode: 'direct' } };
  const OPEN: AgentPackage = { ...AGY, package: 'open', title: 'Open', spec: { ...AGY.spec, name: 'Open', harness: '$inputs.harness' }, inputs: { properties: { harness: { enum: ['agy', 'claude', 'codex'], default: 'agy' } } } };
  const props = { loadHarnesses: async () => TOOLS, loadPackages: async () => [AGY, general('claude'), OPEN], readPackage: async (n: string) => ({ agy: AGY, open: OPEN })[n] ?? general(n) };
  const saved = (harness: string, more: Partial<SavedAgent> = {}) => ({ id: 'a_1', name: 'Rex', harness, access: 'subscription', mode: 'direct', ...more }) as SavedAgent;
  const offered = async (name: string) => {
    await click(q(`[name="${name}"]`));
    const all = [...document.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'));
    await click(q(`[name="${name}"]`));
    return all;
  };
  const tools = () => [...document.querySelectorAll('[data-harness]')].map((b) => b.getAttribute('data-harness'));

  it('is a package as any other, and an agent is made from it by its name alone', async () => {
    const { create } = await form(props);
    expect(await offered('package')).toEqual(['agy', 'claude', 'open']);
    await choose(document, 'package', 'agy');
    await submit();
    expect(create.mock.calls[0][0]).toEqual({ from: { package: 'agy' } });
  });

  it('is nothing a saved agent on another tool can be switched to', async () => {
    await form({ ...props, edit: saved('claude') });
    expect(await offered('harness')).toEqual(['claude', 'codex']);
    unmountAll();
    await form({ ...props, edit: saved('claude', { from: { package: 'open', version: 1 } }) });
    expect(tools()).toEqual(['claude', 'codex']);
  });

  it('stays the tool of an agent that is on it, which saves as it was', async () => {
    const updateAgent = vi.fn(async (_id: string, f: object) => ({ ...saved('agy'), ...f }) as SavedAgent);
    await form({ ...props, edit: saved('agy'), updateAgent });
    expect(q('[name="harness"]')!.textContent).toBe('Antigravity');
    await submit();
    expect(updateAgent).toHaveBeenCalledWith('a_1', { name: 'Rex', harness: 'agy', access: 'subscription', description: '' });
    unmountAll();
    await form({ ...props, edit: saved('agy', { from: { package: 'agy', version: 3 } }) });
    expect(q('[data-harness][aria-checked="true"]')!.textContent).toBe('Antigravity');
  });
});

describe('a missing model key', () => {
  const FAKE = 'fake-value-0000';
  const words = Object.assign(new Error('the value must be one line'), { status: 400 });
  const saver = (put = vi.fn(async (name: string): Promise<SecretStatus> => ({ name, set: true, version: '1' }))) => ({ put, onSaved: vi.fn(), onStale: vi.fn() });
  const key = () => q<HTMLInputElement>('input[type="password"]');

  it('is asked for right under Access, saved there, and then its field goes', async () => {
    const save = saver();
    const { again, create } = await form({ secrets: [], saveSecret: save });
    expect(key()).toBeNull();
    await click(q('[data-access="api"]'));
    expect(key()!.closest('.nd-field')!.querySelector('[data-access]')).not.toBeNull();
    await type(key()!, ` ${FAKE} `);
    await click(q('.key-save'));
    expect(save.put).toHaveBeenCalledWith('model/anthropic', FAKE);
    expect(save.onSaved).toHaveBeenCalledWith({ name: 'model/anthropic', set: true, version: '1' });
    await again({ secrets: [{ name: 'model/anthropic', set: true }], saveSecret: save });
    expect(key()).toBeNull();
    await submit();
    expect(create.mock.calls[0][0]).toEqual({ from: { package: 'claude' }, access: 'api' });
  });

  it('typed and not saved holds Create with one line, which goes once it is saved', async () => {
    const save = saver();
    const { create } = await form({ secrets: [], saveSecret: save });
    await click(q('[data-access="api"]'));
    await type(key()!, FAKE);
    await submit();
    expect(create).not.toHaveBeenCalled();
    expect(q('.key-first')!.textContent).toBe('Save the Anthropic API key first, or clear the field.');
    await click(q('.key-save'));
    expect(q('.key-first')).toBeNull();
    await submit();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('is not asked for again before Create, once the field was cleared', async () => {
    await form({ secrets: [], saveSecret: saver() });
    await click(q('[data-access="api"]'));
    await type(key()!, FAKE);
    expect([...q('.ad-key .cs-input')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Save']);
    await submit();
    expect(q('.key-first')).not.toBeNull();
    await type(key()!, '');
    await type(key()!, FAKE);
    expect(q('.key-first')).toBeNull();
  });

  it('gives its focus to Model where the harness has one access', async () => {
    const one = [{ ...HARNESSES[0], access: HARNESSES[0].access!.filter((a) => a.kind === 'api') }] as Harness[];
    await form({ loadHarnesses: async () => one, readPackage: async (n) => ({ ...general(n), spec: { ...general(n).spec, access: 'api' } }), secrets: [], saveSecret: saver() });
    await type(key()!, FAKE);
    await click(q('.key-save'));
    expect((document.activeElement as HTMLInputElement).name).toBe('model');
  });

  it('holds Create while it is on its way, and is never carried to another vendor', async () => {
    let answer!: (s: SecretStatus) => void;
    const save = saver(vi.fn(() => new Promise<SecretStatus>((r) => (answer = r))));
    const { create } = await form({ secrets: [], saveSecret: save });
    await click(q('[data-access="api"]'));
    await type(key()!, FAKE);
    await click(q('[data-access="openrouter"]'));
    expect(key()!.value).toBe('');
    await type(key()!, FAKE);
    await click(q('.key-save'));
    expect(q<HTMLButtonElement>('.ad-save')!.disabled).toBe(true);
    await submit();
    expect(create).not.toHaveBeenCalled();
    await act(async () => answer({ name: 'model/openrouter', set: true }));
    expect(q<HTMLButtonElement>('.ad-save')!.disabled).toBe(false);
    expect(save.put).toHaveBeenCalledTimes(1);
  });

  it('replaces one that cannot be used, with its version, and says when it changed elsewhere', async () => {
    const save = saver(vi.fn(async () => Promise.reject(Object.assign(new Error('version changed'), { status: 412 }))));
    await form({ secrets: [{ name: 'model/anthropic', set: true, unusable: true, version: '3' }], saveSecret: save });
    await click(q('[data-access="api"]'));
    expect(q('.ad-key .form-warn')!.textContent).toBe('It cannot be used. Set it again.');
    await type(key()!, FAKE);
    await click(q('.key-save'));
    expect(save.put).toHaveBeenCalledWith('model/anthropic', FAKE, '3');
    expect(q('.ad-key .form-error')!.textContent).toBe('version changed');
    expect(q('.secrets-stale')!.textContent).toBe('It changed elsewhere. The list was read again.');
    expect(save.onStale).toHaveBeenCalledTimes(1);
  });

  it('is saved as on the Models page: the same call, and the same words for a refusal', async () => {
    const said: unknown[] = [];
    for (const where of ['form', 'models']) {
      const put = vi.fn(async (): Promise<SecretStatus> => Promise.reject(words));
      let submitKey = () => click(q('.key-save'));
      if (where === 'form') {
        await form({ secrets: [], saveSecret: saver(put) });
        await click(q('[data-access="api"]'));
      } else {
        await render(<ModelsPage api={{ list: async () => [], put, remove: vi.fn() }} nav={{}} />);
        await flush();
        await click(document.querySelector('.new-model'));
        submitKey = async () => act(async () => q('[type="password"]')!.closest('form')!.requestSubmit());
      }
      await type(key()!, `${FAKE}\n`);
      await submitKey();
      await flush();
      said.push([put.mock.calls, document.querySelector('.agent-form .form-error')!.textContent, key()!.value, key()!.name, key()!.placeholder]);
      unmountAll();
      document.body.innerHTML = '';
    }
    expect(said[0]).toEqual([[['model/anthropic', FAKE]], 'the value must be one line', '', 'model-anthropic', 'sk-ant-…']);
    expect(said[1]).toEqual(said[0]);
  });
});

describe("the key's lines", () => {
  it('are typed in the editor of the API keys page: the same field, words and faults', async () => {
    const seen: string[][] = [];
    for (const where of ['form', 'keys']) {
      let at: string;
      if (where === 'form') {
        await form();
        await click(q('[data-view="lines"]'));
        at = '.agent-key';
      } else {
        window.history.replaceState(null, '', '/keys');
        await render(<ApiKeysPage api={KEYS} nav={{}} />);
        await flushTurns(3);
        await click(document.querySelector('[data-key] .act-edit'));
        at = '.key-edit';
      }
      const box = document.querySelector<HTMLTextAreaElement>(`${at} [name="lines"]`)!;
      const out = [box.value, String(box.rows)];
      for (const text of ['{"forbid": [{"action": "send"}]}', '{"allow": []}', '{"forbid": [', '[]', '{"deny": []}']) {
        await type(box, text);
        out.push(document.querySelector(`${at} label .nd-note`)!.textContent!);
      }
      seen.push(out);
      unmountAll();
      document.body.innerHTML = '';
    }
    expect(seen[0]).toContain('Keeps everything the keys above it allow. May not send.');
    expect(seen[0]).toContain('A key holds allow and forbid only, not deny.');
    expect(seen[1]).toEqual(seen[0]);
  });
});
