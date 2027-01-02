// @vitest-environment jsdom
// The agent form while the harnesses are read, which takes seconds when a machine has
// just started (issue 428): it is drawn at once, and only what needs them waits.
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentDraft, AgentsDialog } from '../components/AgentsDialog';
import { Harness, SavedAgent } from '../types';
import { choose, click, flush, packagesFor, render, selectIn, unmountAll } from './helpers';

const HARNESSES = [
  {
    name: 'claude', label: 'Claude Code', found: true,
    access: [
      { kind: 'subscription', label: '', models: ['opus'], any_model: true },
      { kind: 'api', label: '', models: ['sonnet'], any_model: true, key_name: 'anthropic' },
    ],
  },
] as unknown as Harness[];
const MADE = { id: 'a_1', name: 'Lead', harness: 'claude', access: 'api', model: 'sonnet', mode: 'direct' } as SavedAgent;

afterEach(unmountAll);

const form = () => document.querySelector('.agent-form')!;
const save = () => form().querySelector<HTMLButtonElement>('.ad-save')!;
const access = () => form().querySelector('.ad-access')!;
async function open(more: Partial<React.ComponentProps<typeof AgentsDialog>> = {}) {
  let answer = (_: Harness[]) => {};
  let refuse = (_: Error) => {};
  const loadHarnesses = vi.fn(() => new Promise<Harness[]>((ok, no) => ((answer = ok), (refuse = no))));
  const createAgent = vi.fn(async () => MADE);
  const updateAgent = vi.fn(async () => MADE);
  await render(<AgentsDialog loadHarnesses={loadHarnesses} {...packagesFor(HARNESSES)} createAgent={createAgent} updateAgent={updateAgent} onClose={() => undefined} {...more} />);
  await flush();
  return { createAgent, updateAgent, come: () => act(async () => answer(HARNESSES)), fail: () => act(async () => refuse(new Error('no answer'))) };
}

it('a new agent: the package fills the form, which can be sent, while Access and Model say Loading… in their places', async () => {
  const { createAgent, come } = await open();
  expect(form().querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('Claude Code');
  expect(access().textContent).toBe('AccessLoading…');
  expect(selectIn(form(), 'model')!.textContent).toContain('Loading…');
  expect(save().disabled).toBe(false);
  await come();
  expect(access().querySelector('[data-access="subscription"]')!.getAttribute('aria-checked')).toBe('true');
  expect(form().querySelector('.loading')).toBeNull();
  await click(save());
  expect(createAgent).toHaveBeenCalledOnce();
});

it('it can be made before they are read', async () => {
  const { createAgent } = await open();
  await act(async () => void form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(createAgent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ from: expect.objectContaining({ package: 'claude' }) }));
});

it('an edit shows the agent at once, with its own harness alone, and keeps its access and model', async () => {
  const { come } = await open({ edit: MADE });
  expect(form().querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('Lead');
  expect(selectIn(form(), 'harness')!.textContent).toContain('Claude Code');
  await come();
  expect(access().querySelector('[data-access="api"]')!.getAttribute('aria-checked')).toBe('true');
  expect(form().querySelector<HTMLInputElement>('input[name="model"]')!.value).toBe('sonnet');
});

it('an access picked before keeps when the package changes while they are read again', async () => {
  const two = [...HARNESSES, { ...HARNESSES[0], name: 'claude-2' }] as Harness[];
  const pk = packagesFor(two);
  const same = async (n: string) => ({ ...(await pk.readPackage(n)), spec: { ...(await pk.readPackage(n)).spec, harness: 'claude' } });
  const kept = { current: null as AgentDraft | null };
  const first = await open({ kept, loadPackages: pk.loadPackages, readPackage: same });
  await first.come();
  await click(access().querySelector('[data-access="api"]'));
  const draft = kept.current;
  unmountAll();
  const again = await open({ kept: { current: draft }, loadPackages: pk.loadPackages, readPackage: same });
  await choose(form(), 'package', 'claude-2');
  await again.come();
  expect(access().querySelector('[data-access="api"]')!.getAttribute('aria-checked')).toBe('true');
});

it('when they cannot be read, Access says why and the rest still works', async () => {
  const { fail } = await open();
  await fail();
  expect(access().querySelector('.form-error')!.textContent).toBe('no answer');
  expect(save().disabled).toBe(false);
});
