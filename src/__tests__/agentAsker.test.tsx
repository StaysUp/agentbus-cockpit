// @vitest-environment jsdom
// An agent the upgrade to 0.7.6 made: no mode (it works in its workspace's) and
// box asker (it runs in the box when whoever asks it does). The
// line says both in words, the form asks for the box alone, and a save never sends
// the mode.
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
const COPY = [{ action: 'permissions' }, { action: 'applyWorkspace' }];
const MODES = ['', 'direct', 'copy'] as const;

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
const picked = (label: string) => q(`[role="radiogroup"][aria-label="${label}"] [aria-checked="true"]`)?.textContent;
const choices = (label: string) => [...document.querySelectorAll(`[role="radiogroup"][aria-label="${label}"] button`)].map((b) => b.textContent);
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

describe('the form', () => {
  it.each(MODES)('says the box in words, as a choice, only for an agent whose box is its asker\'s, and no mode: "%s"', async (mode) => {
    await form({ mode });
    expect(q('[aria-label="Mode"]')).toBeNull();
    expect(picked('Box')).toBe('As whoever asks it');
    expect(choices('Box')).toEqual(['As whoever asks it', 'On', 'Off']);
    expect(q('.box-warn')).toBeNull();
    unmountAll();
    await form({ mode: 'direct', box: undefined });
    expect(q('[aria-label="Box"]')).toBeNull();
    expect(q('[name="box"]')!.getAttribute('aria-checked')).toBe('true');
  });

  it('a change put back is none', async () => {
    const at = await form({}, { forbid: [{ action: 'permissions', except: ['box'] }] });
    for (const sel of ['[data-box="none"]', '[data-box=""]', '[data-box="asker"]']) await click(q(sel));
    await save();
    expect(at.puts[0]).not.toHaveProperty('mode');
    expect(at.puts[0]).not.toHaveProperty('box');
    expect(at.lines).toEqual([]);
  });
});

describe('a change of the box', () => {
  it('to none sends it alone, and its permissions line skips the box', async () => {
    const at = await form({ mode: 'direct' }, { forbid: [{ action: 'permissions' }] });
    await click(q('[data-box="none"]'));
    expect(q('.box-warn')).not.toBeNull();
    await save();
    expect(at.puts).toEqual([expect.objectContaining({ box: 'none' })]);
    expect(at.puts[0]).not.toHaveProperty('mode');
    expect(at.lines).toEqual([{ forbid: [{ action: 'permissions', except: ['box'] }] }]);
  });

  it('to on sends it alone', async () => {
    const at = await form({}, { forbid: [{ action: 'permissions', except: ['box'] }] });
    await click(q('[data-box=""]'));
    await save();
    expect(at.puts[0].box).toBe('');
    expect(at.puts[0]).not.toHaveProperty('mode');
    expect(at.lines).toEqual([{ forbid: [{ action: 'permissions' }] }]);
  });

});

it('a Copy agent that asks for no box can take that back, and no other has the switch', async () => {
  await form({ mode: 'copy', box: undefined });
  expect(q('[name="box"], [data-box]')).toBeNull();
  unmountAll();
  const at = await form({ mode: 'copy', box: 'none' });
  const on = () => q('[name="box"]')!.getAttribute('aria-checked');
  expect([on(), q('.box-warn')]).toEqual(['false', null]);
  expect(q('.ad-setup')!.textContent).not.toContain('In a copy');
  // It stays in place once it is on, so a press can be put back.
  await click(q('[name="box"]'));
  expect(on()).toBe('true');
  await save();
  expect(at.puts[0].box).toBe('');
  expect(at.puts[0]).not.toHaveProperty('mode');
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

// Shows the key's lines as text, types text there if given, and answers with it.
const SKIPS = { forbid: [{ action: 'permissions', except: ['box'] }] };
const PLAIN = { forbid: [{ action: 'permissions' }] };
const shown = () => q<HTMLTextAreaElement>('[name="lines"]')!.value;
const typeLines = async (text: string) => {
  await click(q('[data-view="lines"]'));
  await act(async () => {
    const el = q<HTMLTextAreaElement>('[name="lines"]')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('lines typed, then the box pressed', () => {
  // Spaced as no program would, so a text written anew is seen.
  const text = (perm: string) => `{"forbid": [ ${perm},{"action":"send"} ]}`;
  const skips = text('{"action":"permissions","except":["box"]}');
  const plain = text('{"action":"permissions"}');

  it.each([['On', '', SKIPS, skips, PLAIN], ['Off', 'none', PLAIN, plain, SKIPS]] as const)('%s and back leaves them to the letter', async (_word, box, policy, typed, there) => {
    const at = await form({}, policy as unknown as KeyPolicy);
    await typeLines(typed);
    await click(q(`[data-box="${box}"]`));
    expect(JSON.parse(shown())).toEqual({ forbid: [...there.forbid, { action: 'send' }] });
    await click(q('[data-box="asker"]'));
    expect(shown()).toBe(typed);
    await save();
    expect(at.puts[0]).not.toHaveProperty('box');
    expect(at.lines).toEqual([JSON.parse(typed)]);
  });

  it('Off in Copy changes none of them', async () => {
    const at = await form({ mode: 'copy' }, PLAIN);
    await typeLines(plain);
    await click(q('[data-box="none"]'));
    expect(shown()).toBe(plain);
    await save();
    expect(at.puts[0].box).toBe('none');
    expect(at.lines).toEqual([JSON.parse(plain)]);
  });

  it('typing again starts from what is shown', async () => {
    const at = await form({}, PLAIN);
    await typeLines(plain);
    await click(q('[data-box="none"]'));
    await typeLines(shown().replace('send', 'delete'));
    await save();
    expect(at.lines).toEqual([{ forbid: [...SKIPS.forbid, { action: 'delete' }] }]);
  });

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

describe('a save that went half through', () => {
  it.each([['On', '', SKIPS, PLAIN], ['Off', 'none', PLAIN, SKIPS]] as const)('its key saved with the box %s: put back, the key is as it was', async (_word, box, policy, there) => {
    const at = await form({}, policy as unknown as KeyPolicy, 0, 1);
    await click(q(`[data-box="${box}"]`));
    await save();
    expect([at.lines, at.closed]).toEqual([[there], false]);
    await click(q('[data-box="asker"]'));
    await save();
    expect(at.closed).toBe(true);
    expect(at.puts[0]).not.toHaveProperty('box');
    expect(at.key.policy).toEqual(policy);
  });

});

describe('a key that cannot be read', () => {
  it.each(['', 'none'])('a change of the box to "%s" says so and saves nothing', async (box) => {
    const at = await form({}, PLAIN, 0, 0, true);
    await click(q(`[data-box="${box}"]`));
    await save();
    expect([at.puts, at.closed]).toEqual([[], false]);
    expect(q('.nd-foot .form-error')!.textContent).toContain('no answer');
  });

  it('whose lines cannot be read either; a change of the description alone still saves', async () => {
    const at = await form({ mode: 'direct', box: 'none' });
    unmountAll();
    const none = await form({ mode: 'direct', box: 'none' }, null as never);
    await click(q('[name="box"]'));
    await save();
    expect([none.puts, at.puts]).toEqual([[], []]);
    expect(q('.nd-foot .form-error')!.textContent).toBe('Its lines cannot be read, so it allows nothing.');
    await click(q('[name="box"]'));
    await describeIt('New words');
    await save();
    expect(none.puts).toHaveLength(1);
  });
});

it('each choice of the box says its own, in one sentence', async () => {
  await form();
  const titles = [...document.querySelectorAll<HTMLElement>('[data-box]')].map((b) => b.title);
  expect(titles).toEqual([
    'It has the box only when the agent that asks it has one.',
    'The box keeps its commands inside the folder it works in.',
    'Its commands can write beyond your folder.',
  ]);
  const said = q('[aria-label="Box"]')!.getAttribute('aria-description')!;
  expect(said.startsWith('On: The box keeps')).toBe(true);
  for (const t of titles) expect(said.split(t)).toHaveLength(2);
});

describe('every order of presses ends where it began', () => {
  const PRESSES = ['[data-box="asker"]', '[data-box=""]', '[data-box="none"]', '[data-view="switches"]', '[data-view="lines"]'];
  const orders = (n: number): string[][] => (n === 0 ? [[]] : orders(n - 1).flatMap((o) => PRESSES.map((p) => [...o, p])));
  const back = async () => {
    for (const sel of ['[data-box="asker"]', '[data-view="lines"]']) await click(q(sel));
  };
  const KEYS: [string, KeyPolicy, string?][] = [
    ['a plain line', PLAIN],
    ['a line that skips the box', SKIPS],
    ['both, and more', { forbid: [...SKIPS.forbid, ...COPY, { action: 'permissions', except: ['createAgent', 'box'] }] }],
    ['a plain line, typed', PLAIN, '{"forbid":[ {"action":"permissions"} ]}'],
    ['a line that skips the box, typed', SKIPS, '{"forbid":[ {"action":"permissions","except":["box"]} ]}'],
  ];

  // Two presses reach every state of the form; with a typed text, three. Each test
  // walks the orders that begin alike, on a form of its own.
  const WALKS = MODES.flatMap((mode) => KEYS.flatMap(([what, policy, typed]) => orders(typed ? 2 : 1).map((first) => ({ mode, what, policy, typed, first }))));
  it.each(WALKS)('and nothing is sent: mode "$mode", $what, from $first', async ({ mode, policy, typed, first }) => {
    const at = await form({ mode }, policy);
    await click(q('[data-view="lines"]'));
    if (typed) await typeLines(typed);
    const before = shown();
    for (const order of orders(1).map((last) => [...first, ...last])) {
      for (const sel of order) await click(q(sel));
      await back();
      if (shown() !== before) expect(shown(), order.join(' ')).toBe(before);
    }
    expect(picked('Box')).toBe('As whoever asks it');
    await save();
    expect(at.lines).toEqual([]);
    expect(at.puts).toHaveLength(1);
    expect(at.puts[0]).not.toHaveProperty('mode');
    expect(at.puts[0]).not.toHaveProperty('box');
  });
});
