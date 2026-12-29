// @vitest-environment jsdom
// The New agent form as a person walks it (0.7.5): the name follows From alone, a
// choice changes nothing above it, help is on hover, From takes back only what the
// last package filled in, and a missing model key is saved where Access asks for it,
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
  inputs: { properties: { harness: { enum: ['claude', 'codex'] } } },
  needs: { policy: { forbid: [{ action: 'send' }] } },
  spec: { name: 'reviewer-agent', harness: '$inputs.harness', access: 'subscription', model: 'sonnet', mode: 'copy', description: 'Reads a change.' },
};
const NOTES: AgentPackage = { kind: 'agent', package: 'notes', version: 1, title: 'Release notes', spec: { harness: 'claude', access: 'subscription', model: 'opus', mode: 'direct', description: 'Writes notes.' } };
const DIRECT_REVIEWER: AgentPackage = { ...REVIEWER, spec: { ...REVIEWER.spec, mode: 'direct' } };
const PACKAGES = [REVIEWER, NOTES];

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
  await flushTurns(3);
  return { create, again: (more: typeof p) => act(async () => r.root.render(<AgentsDialog {...props} {...more} />)) };
}

describe('the name', () => {
  it("is From's own, by its title, and nothing else changes it", async () => {
    await form();
    expect(value('name')).toBe('Claude Code');
    await type(field('model'), 'sonnet');
    await click(q('[data-access="openrouter"]'));
    expect(value('name')).toBe('Claude Code');
    await choose(document, 'from', 'package:reviewer');
    expect(value('name')).toBe('Reviewer');
    await click(q('[data-harness="codex"]'));
    expect(value('name')).toBe('Reviewer');
    await choose(document, 'from', 'harness:codex');
    expect(value('name')).toBe('Codex');
  });

  it('stays as typed, and emptied by hand stays empty, so Create asks for one', async () => {
    const { create } = await form();
    await type(field('name'), 'Mine');
    await choose(document, 'from', 'package:reviewer');
    expect(value('name')).toBe('Mine');
    await type(field('name'), '');
    await choose(document, 'from', 'harness:codex');
    expect(value('name')).toBe('');
    await submit();
    expect(create).not.toHaveBeenCalled();
    expect(q('.nd-foot .form-error')!.textContent).toBe('Give the agent a name.');
  });

  it("From's own is selected on focus, to type over; a typed one is not", async () => {
    await form();
    const el = field('name');
    const marked = () => el.value.slice(el.selectionStart!, el.selectionEnd!);
    await act(async () => el.focus());
    expect(marked()).toBe('Claude Code');
    await type(el, 'Lead');
    await act(async () => { el.blur(); el.setSelectionRange(4, 4); el.focus(); });
    expect(marked()).toBe('');
  });

  it('is a free one when a saved agent has it, in any capitals', async () => {
    const agents = [{ name: 'claude code' }, { name: 'Claude Code 2' }, { name: 'Reviewer' }] as SavedAgent[];
    const { create } = await form({ agents });
    expect(value('name')).toBe('Claude Code 3');
    await choose(document, 'from', 'package:reviewer');
    expect(value('name')).toBe('Reviewer 2');
    await submit();
    expect(create.mock.calls[0][0]).toMatchObject({ name: 'Reviewer 2' });
  });

  it('holds still while a save is in flight, though the new agent is listed already', async () => {
    const { again } = await form({ createAgent: () => new Promise(() => undefined) });
    await submit();
    await again({ createAgent: () => new Promise(() => undefined), agents: [{ name: 'Claude Code' }] as SavedAgent[] });
    expect(value('name')).toBe('Claude Code');
  });
});

describe('the help', () => {
  const title = (el: Element | null) => el?.getAttribute('title') ?? null;
  const described = (sel: string) => q(sel)!.getAttribute('aria-description');

  it('is on a control that is clear from itself, and on a label only where that is not enough', async () => {
    await form({ readPackage: async () => DIRECT_REVIEWER });
    await choose(document, 'from', 'package:reviewer');
    const labels = [...document.querySelectorAll('.agent-form .ad-set span[title]')].filter((x) => !x.matches('.nd-seg'));
    expect(labels.map((l) => l.textContent)).toEqual(['From', 'Name', 'Model (optional)', 'Home', 'Its key may']);
    // Every choice says itself: each option its own, or the group for all.
    const options = [...document.querySelectorAll('.agent-form [role="radio"]')];
    expect(options.length).toBeGreaterThan(8);
    for (const o of options) expect(title(o) ?? title(o.parentElement), o.textContent!).toBeTruthy();
    const switches = [...document.querySelectorAll('.agent-form [role="switch"]')];
    expect(switches).toHaveLength(5);
    for (const s of switches) expect(title(s)!.length).toBeGreaterThan(20);
    // An input's help is its placeholder.
    for (const name of ['name', 'model', 'description']) expect((field(name) as HTMLInputElement).placeholder, name).toBeTruthy();
  });

  it('is said once: no text twice, none in sight, and no line or icon', async () => {
    await form();
    await choose(document, 'from', 'package:reviewer');
    const said = [...document.querySelectorAll('.agent-form [title]')].map((x) => title(x)!);
    expect(new Set(said).size).toBe(said.length);
    for (const t of said) expect(document.querySelector('.agent-form')!.textContent).not.toContain(t);
    expect([...document.querySelectorAll('.act-info, .ad-set .nd-note, .ad-set .form-warn, .ad-set .form-error')]).toEqual([]);
  });

  it('is all in the description of its control, for a screen reader', async () => {
    await form();
    await choose(document, 'from', 'package:reviewer');
    expect(described('[name="from"]')).toContain('A harness is the tool that runs the agent.');
    expect(described('[name="name"]')).toBe('What the agent is called. It follows From until you type one.');
    expect(described('[aria-label="Access"]')).toContain('How it reaches its model');
    expect(described('[name="model"]')).toContain('type a model id');
    expect(described('[aria-label="Home"]')).toContain('cannot change after');
    expect(described('.may-list')).toContain('What its key allows');
  });

  it('on edit says nothing that is true of a new agent alone', async () => {
    await form({ edit: { id: 'a_1', name: 'Rex', harness: 'claude', access: 'subscription', mode: 'direct', home: 'agent' } as SavedAgent });
    expect(document.querySelector('.agent-form')!.outerHTML).not.toContain('It follows From');
    expect(title(q('[name="from"]'))).toBe('The tool that runs the agent.');
    expect(described('[name="from"]')).toBe('The tool that runs the agent.');
    expect(title(q('.ad-fixed'))).toBe('Its turns use a home of its own, with its own sign-in.');
  });
});

describe('Setup', () => {
  it.each([undefined, { id: 'a_1', name: 'Rex', harness: 'claude', access: 'subscription', mode: 'direct' } as SavedAgent])(
    'holds where it works, the box and the home, in that order, between Description and the key: %#',
    async (edit) => {
      await form(edit && { edit: { ...edit, key_id: ROOT.id } });
      const setup = q('[role="group"][aria-label="Setup"]')!;
      expect(setup.previousElementSibling!.querySelector('[name="description"]')).not.toBeNull();
      expect(setup.nextElementSibling!.classList).toContain('agent-key');
      expect([...setup.children].map((x) => x.querySelector('[role="radiogroup"], [role="switch"], .ad-fixed')?.textContent ?? x.textContent)).toEqual([
        'Setup', 'It works in the folder itself, so its edits land there at once.', 'Runs in a box', edit ? 'Mine' : "MineThe agent's own",
      ]);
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
    ['access', '[data-access="api"]'], ['access', '[data-access="openrouter"]'], ['harness', '[data-harness="codex"]'],
    ['box', '[name="box"]'],
    ['switch', '[name="may-write"]'], ['view', '[data-view="lines"]'], ['setup', '[data-home="agent"]'],
  ])('of %s changes nothing above it: %s', async (_what, sel) => {
    await form({ readPackage: async () => DIRECT_REVIEWER, secrets: [], saveSecret: { put: vi.fn(), onSaved: vi.fn(), onStale: vi.fn() } });
    await choose(document, 'from', 'package:reviewer');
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

describe('a change of From', () => {
  it("takes back all the last package filled in, its key's lines too", async () => {
    const { create } = await form();
    await choose(document, 'from', 'package:reviewer');
    expect([value('model'), value('description')]).toEqual(['sonnet', 'Reads a change.']);
    expect(q('[name="may-send"]')!.getAttribute('aria-checked')).toBe('false');
    await choose(document, 'from', 'harness:codex');
    expect([value('model'), value('description')]).toEqual(['', '']);
    expect(q('[name="may-send"]')!.getAttribute('aria-checked')).toBe('true');
    await submit();
    expect(create.mock.calls[0][0]).toEqual({ name: 'Codex', harness: 'codex', access: 'subscription', mode: 'direct', home: 'person' });
  });

  it('keeps each field the person set, and fills the others from the new package', async () => {
    await form();
    await choose(document, 'from', 'package:reviewer');
    await type(field('description'), 'My own words.');
    await choose(document, 'from', 'package:notes');
    expect([value('model'), value('description')]).toEqual(['opus', 'My own words.']);
    await type(field('model'), 'typed-one');
    await choose(document, 'from', 'harness:claude');
    expect([value('model'), value('description')]).toEqual(['typed-one', 'My own words.']);
    // A model of Claude's own is none of Codex's. The next package may fill it again.
    await choose(document, 'from', 'harness:codex');
    expect(value('model')).toBe('');
    await choose(document, 'from', 'package:reviewer');
    expect(value('model')).toBe('sonnet');
  });

  it('a field put back as it was is not one the person set', async () => {
    await form();
    await type(field('description'), 'Mine.');
    await type(field('description'), '');
    await type(field('model'), 'x');
    await type(field('model'), '');
    await choose(document, 'from', 'package:reviewer');
    expect([value('model'), value('description')]).toEqual(['sonnet', 'Reads a change.']);
  });

  it('keeps the access the person chose where the new harness has it, and an access picked keeps the harness', async () => {
    await form();
    await choose(document, 'from', 'package:reviewer');
    await click(q('[data-harness="codex"]'));
    await click(q('[data-access="openrouter"]'));
    expect([picked('harness'), picked('access'), value('model')]).toEqual(['codex', 'openrouter', 'x/first']);
    await choose(document, 'from', 'harness:claude');
    expect(picked('access')).toBe('openrouter');
    // Back on the package's own access, its own model is back.
    await choose(document, 'from', 'package:notes');
    await click(q('[data-access="subscription"]'));
    expect(value('model')).toBe('opus');
  });
});

describe('the harness under From', () => {
  it('shows when a package takes several, and not for one that names its own', async () => {
    await form();
    expect(q('[data-harness]')).toBeNull();
    await choose(document, 'from', 'package:notes');
    expect(q('[data-harness]')).toBeNull();
    await choose(document, 'from', 'package:reviewer');
    expect(q('.ad-from-field [data-harness]')).not.toBeNull();
  });
});

describe('the box', () => {
  it('is on, with its switch for a Direct agent, and says the risk only while it is off', async () => {
    await form();
    const setup = () => q('.ad-setup')!;
    expect(setup().querySelector('[name="box"]')!.getAttribute('aria-checked')).toBe('true');
    expect(q('.box-warn')).toBeNull();
    await click(q('[name="box"]'));
    expect(setup().querySelector('.box-warn')!.textContent).toBe('With no box, its commands can write outside your folder.');
    // Turned off, it stays in sight for a package that works in a copy: it would be sent.
    await choose(document, 'from', 'package:reviewer');
    expect(q('.box-warn')).toBeNull();
    await click(q('[name="box"]'));
    expect(q('[name="box"]')).toBeNull();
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
    expect(create.mock.calls[0][0]).toEqual({ name: 'Claude Code', harness: 'claude', access: 'api', mode: 'direct', home: 'person' });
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
    await submit();
    expect(q('.key-first')).not.toBeNull();
    await click(q('.key-reset'));
    await type(key()!, FAKE);
    expect(q('.key-first')).toBeNull();
  });

  it('gives its focus to Model where the harness has one access', async () => {
    const one = [{ ...HARNESSES[0], access: HARNESSES[0].access!.filter((a) => a.kind === 'api') }] as Harness[];
    await form({ loadHarnesses: async () => one, secrets: [], saveSecret: saver() });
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
