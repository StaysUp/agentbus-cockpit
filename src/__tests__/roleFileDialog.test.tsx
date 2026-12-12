// @vitest-environment jsdom
// Starting a new agent from a role file fills Name and Description, from a
// pasted link or a picked file; a bad file says why and changes nothing else.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { Harness } from '../types';
import { flush, render, until } from './helpers';

const HARNESSES: Harness[] = [
  {
    name: 'claude',
    label: 'Claude Code',
    found: true,
    runners: [],
    access: [{ kind: 'subscription', label: 'Claude subscription', models: ['sonnet', 'opus'], any_model: true }],
  } as Harness,
];

const ROLE = '---\nname: Reviewer\ndescription: Reads diffs and finds what would break.\n---\n\n# Reviewer\n';

const open = () =>
  render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} />);

const value = (name: string) => (document.querySelector(`.agent-form [name="${name}"]`) as HTMLInputElement).value;

const type = async (input: HTMLInputElement, text: string) => {
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('New agent from a role file', () => {
  it('a pasted link fills Name and Description, and leaves the model and mode alone', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, statusText: 'OK', text: async () => ROLE })),
    );
    const r = await open();
    await flush();
    const before = { model: value('model'), mode: (document.querySelector('[data-mode].on') as HTMLElement | null)?.textContent };
    await type(document.querySelector('input[name="roleUrl"]') as HTMLInputElement, 'https://example.com/roles/reviewer.md');
    await act(async () => {
      (Array.from(document.querySelectorAll('.ad-role button')).find((b) => b.textContent === 'Load') as HTMLButtonElement).click();
    });
    await until(() => value('name') === 'Reviewer', 'the role name');
    expect(value('description')).toBe('Reads diffs and finds what would break.');
    // The person still picks the model and the mode.
    expect({ model: value('model'), mode: (document.querySelector('[data-mode].on') as HTMLElement | null)?.textContent }).toEqual(before);
    expect(document.querySelector('.ad-role .form-error')).toBeNull();
    r.unmount();
  });

  it('a picked file fills the same fields', async () => {
    const r = await open();
    await flush();
    const file = new File([ROLE], 'reviewer.md', { type: 'text/markdown' });
    const input = document.querySelector('input.ad-file') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await until(() => value('name') === 'Reviewer', 'the role name from a file');
    expect(value('description')).toBe('Reads diffs and finds what would break.');
    r.unmount();
  });

  it('a malformed file says why and leaves the form as it was', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, statusText: 'OK', text: async () => '# No front matter\n' })),
    );
    const r = await open();
    await flush();
    const name = value('name');
    await type(document.querySelector('input[name="roleUrl"]') as HTMLInputElement, 'https://example.com/roles/broken.md');
    await act(async () => {
      (Array.from(document.querySelectorAll('.ad-role button')).find((b) => b.textContent === 'Load') as HTMLButtonElement).click();
    });
    await until(() => !!document.querySelector('.ad-role .form-error'), 'the role error');
    expect(document.querySelector('.ad-role .form-error')!.textContent).toMatch(/starts with ---/);
    expect(value('name')).toBe(name);
    r.unmount();
  });

  it('a link that is not a link says so', async () => {
    const r = await open();
    await flush();
    await type(document.querySelector('input[name="roleUrl"]') as HTMLInputElement, 'not a link');
    await act(async () => {
      (Array.from(document.querySelectorAll('.ad-role button')).find((b) => b.textContent === 'Load') as HTMLButtonElement).click();
    });
    await until(() => !!document.querySelector('.ad-role .form-error'), 'the link error');
    expect(document.querySelector('.ad-role .form-error')!.textContent).toMatch(/http/);
    r.unmount();
  });

  it('is only in the new form, not when editing an agent', async () => {
    const r = await render(
      <AgentsDialog
        loadHarnesses={async () => HARNESSES}
        createAgent={vi.fn()}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        edit={{ id: 'ag_rev', name: 'Reviewer', harness: 'claude', access: 'subscription' }}
      />,
    );
    await flush();
    expect(document.querySelector('.ad-role')).toBeNull();
    r.unmount();
  });
});
