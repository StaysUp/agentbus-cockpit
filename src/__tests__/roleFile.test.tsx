// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { Harness, SavedAgent } from '../types';
import { roleFields, readRoleFile, MAX_ROLE_FILE_BYTES } from '../data/roleFile';
import { click, flush, render, until } from './helpers';

const harnesses: Harness[] = [
  { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [{ kind: 'subscription', label: 'Claude subscription', models: ['sonnet', 'opus'], any_model: true }] } as Harness,
];
const field = (name: string) => document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`.agent-form [name="${name}"]`)!;
const open = (edit?: SavedAgent) => {
  const create = vi.fn(async () => ({} as SavedAgent));
  return render(<AgentsDialog loadHarnesses={async () => harnesses} createAgent={create} updateAgent={vi.fn()} edit={edit} onClose={() => {}} />).then((r) => ({ ...r, create }));
};
async function pick(text: string, filename = 'role.md') {
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
  expect(input).not.toBeNull();
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([text], filename)] });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
}

describe('Role file in New agent', () => {
  it('fills only name and description, preserves the selected mode and model, and creates a normal agent', async () => {
    const r = await open();
    await flush();
    await click(document.querySelector('[data-mode="sandbox"]'));
    const model = field('model');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(model, 'opus');
      model.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(model.value).toBe('opus');
    await pick('---\nname: Release reviewer\ndescription: "Checks changes: scope and tests."\nmode: direct\nmodel: another\n---\n# Not imported\n');
    await until(() => field('name').value === 'Release reviewer', 'loaded role');
    expect(field('description').value).toBe('Checks changes: scope and tests.');
    expect(model.value).toBe('opus');
    await click(document.querySelector('.agent-form button[type=submit]'));
    expect(r.create).toHaveBeenCalledWith({ name: 'Release reviewer', description: 'Checks changes: scope and tests.', mode: 'sandbox', harness: 'claude', access: 'subscription', home: 'person', model: 'opus' });
    r.unmount();
  });

  it('reports invalid files and leaves the form untouched', async () => {
    const r = await open();
    await flush();
    const original = field('name').value;
    await pick('---\nname: Broken\ndescription: [not, text]\n---\n');
    await until(() => !!document.querySelector('.agent-form [role=alert]'), 'role error');
    expect(field('name').value).toBe(original);
    expect(field('description').value).toBe('');
    r.unmount();
  });

  it('is not offered when editing', async () => {
    const r = await open({ id: 'a', name: 'Existing', harness: 'claude', access: 'subscription' } as SavedAgent);
    await flush();
    expect(document.querySelector('input[type=file]')).toBeNull();
    r.unmount();
  });
});


describe('Markdown front matter', () => {
  it('accepts CRLF, BOM, quoted scalars, comments, other fields and multiline descriptions', () => {
    expect(roleFields('\uFEFF---\r\nname: "Research: lead"\r\ndescription: >-\r\n  Reads a brief\r\n  and checks it.\r\ntools: [one, two]\r\n---\r\n# Body')).toEqual({
      name: 'Research: lead', description: 'Reads a brief and checks it.',
    });
    expect(roleFields('---\nname: Reviewer # role\ndescription: |-\n  First line\n  Second line\n---')).toEqual({
      name: 'Reviewer', description: 'First line\nSecond line',
    });
  });
  it.each([
    'name: No front matter\ndescription: Test',
    '---\nname: Missing delimiter\ndescription: Test',
    '---\nname: A\nname: B\ndescription: Test\n---',
    '---\nname: false\ndescription: Test\n---',
    '---\nname: A\ndescription: 42\n---',
    '---\nname: A\ndescription: {}\n---',
    '---\nname: A\ndescription: " "\n---',
    '---\nother: &role Text\nname: *role\ndescription: Test\n---',
    '---\nname: A\ndescription: !tag Text\n---',
    '---\nname: A\ndescription: ' + 'x'.repeat(16385) + '\n---',
  ])('rejects invalid front matter', (input) => {
    expect(() => roleFields(input)).toThrow();
  });
  it('rejects unsuitable extensions and oversized files before reading', async () => {
    await expect(readRoleFile(new File(['---'], 'role.html'))).rejects.toThrow('Markdown');
    await expect(readRoleFile(new File(['x'.repeat(MAX_ROLE_FILE_BYTES + 1)], 'role.md'))).rejects.toThrow('1 MiB');
  });
});
