// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { roleFields } from '../data/roleFile';
import type { Harness, SavedAgent } from '../types';
import { flush, render, unmountAll, until } from './helpers';

vi.mock('yaml', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

afterEach(unmountAll);

const input = '---\nname: Reviewer\ndescription: Checks changes\n---';
const message = 'Could not load the file reader. Reload the page.';

describe('Role file reader load failure', () => {
  it('replaces the raw module-loading error with a useful message', async () => {
    await expect(roleFields(input)).rejects.toThrow(message);
  });

  it('still validates front matter before loading the parser', async () => {
    await expect(roleFields('name: Reviewer')).rejects.toThrow('The Markdown file needs YAML front matter between --- lines.');
  });

  it('shows the reload message, preserves the form and leaves manual editing enabled', async () => {
    const harnesses: Harness[] = [{ name: 'claude', label: 'Claude Code', found: true,
      access: [{ kind: 'subscription', label: 'Claude subscription', models: ['sonnet'] }] }];
    const create = vi.fn(async () => ({} as SavedAgent));
    const r = await render(<AgentsDialog loadHarnesses={async () => harnesses}
      createAgent={create} updateAgent={vi.fn()} onClose={() => {}} />);
    await flush();
    const name = r.container.querySelector<HTMLInputElement>('[name="name"]')!;
    const description = r.container.querySelector<HTMLTextAreaElement>('[name="description"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Manual reviewer');
      name.dispatchEvent(new Event('input', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(description, 'Manually entered description');
      description.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(name.value).toBe('Manual reviewer');
    expect(description.value).toBe('Manually entered description');
    const file = r.container.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(file, 'files', { configurable: true, value: [new File([input], 'role.md')] });
    await act(async () => file.dispatchEvent(new Event('change', { bubbles: true })));
    await until(() => !!r.container.querySelector('.ad-role [role=alert]'), 'role error');
    expect(r.container.querySelector('.ad-role [role=alert]')?.textContent).toBe(message);
    expect(name.value).toBe('Manual reviewer');
    expect(description.value).toBe('Manually entered description');
    expect(r.container.querySelector<HTMLButtonElement>('.ad-role-row button')?.disabled).toBe(false);
    expect(r.container.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(false);
    expect(create).not.toHaveBeenCalled();
    r.unmount();
  });
});
