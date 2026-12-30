// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { Harness, SavedAgent } from '../types';
import { roleFields, readRoleFile, MAX_ROLE_FILE_BYTES } from '../data/roleFile';
import { choose, click, flushTurns, packagesFor, render, selectIn, unmountAll, until } from './helpers';
import { AgentPackage } from '../data/packages';

afterEach(unmountAll);

const harnesses: Harness[] = [
  { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [{ kind: 'subscription', label: 'Claude subscription', models: ['sonnet', 'opus'], any_model: true }] } as Harness,
];
const field = (name: string) => document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`.agent-form [name="${name}"]`)!;
const open = (edit?: SavedAgent, extra?: Partial<ComponentProps<typeof AgentsDialog>>) => {
  const create = vi.fn(async () => ({} as SavedAgent));
  return render(<AgentsDialog loadHarnesses={async () => harnesses} {...packagesFor(harnesses)} createAgent={create} updateAgent={vi.fn()} edit={edit} onClose={() => {}} {...extra} />).then((r) => ({ ...r, create }));
};
async function pick(text: string, filename = 'role.md') {
  const input = document.querySelector<HTMLInputElement>('input[accept*=".md"]')!;
  expect(input).not.toBeNull();
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([text], filename)] });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
}

describe('Role file in New agent', () => {
  it('fills only name and description, leaves the mode and the chosen model, and creates a normal agent', async () => {
    const r = await open();
    await flushTurns(4);
    const model = field('model');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(model, 'opus');
      model.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(model.value).toBe('opus');
    await pick('---\nname: Release reviewer\ndescription: "Checks changes: scope and tests."\nmode: copy\nmodel: another\n---\n# Not imported\n');
    await until(() => field('name').value === 'Release reviewer', 'loaded role');
    expect(field('description').value).toBe('Checks changes: scope and tests.');
    expect(model.value).toBe('opus');
    await click(document.querySelector('.agent-form button[type=submit]'));
    expect(r.create).toHaveBeenCalledWith({ from: { package: 'claude' }, name: 'Release reviewer', description: 'Checks changes: scope and tests.', model: 'opus' });
    r.unmount();
  });

  it('preserves the imported name after another package', async () => {
    const codex = {
      name: 'codex', label: 'Codex', found: true, runners: [],
      access: [{ kind: 'subscription', label: 'Codex subscription', models: ['gpt-5'] }],
    } as Harness;
    const r = await open(undefined, { loadHarnesses: async () => [...harnesses, codex], ...packagesFor([...harnesses, codex]) });
    await flushTurns(4);
    expect(field('name').value).toBe('Claude Code');
    await pick('---\nname: Release reviewer\ndescription: Reads the changes\n---');
    await until(() => field('name').value === 'Release reviewer', 'loaded role');
    await choose(document, 'package', 'codex');
    expect(selectIn(document, 'package')!.value).toBe('codex');
    expect(field('name').value).toBe('Release reviewer');
    expect(field('description').value).toBe('Reads the changes');
    await click(document.querySelector('.agent-form button[type=submit]'));
    expect(r.create).toHaveBeenCalledWith({ from: { package: 'codex' }, name: 'Release reviewer', description: 'Reads the changes' });
    r.unmount();
  });

  const pkg: AgentPackage = {
    kind: 'agent', package: 'reviewer', version: 1,
    spec: { name: 'Package reviewer', harness: 'claude', access: 'subscription', description: 'Package description', model: 'opus', mode: 'copy' },
  };
  // The form opens on Claude's package; the read of the other is the test's.
  const general = packagesFor(harnesses);
  const two = async () => [...(await general.loadPackages()), pkg];
  const read = (of: () => Promise<AgentPackage>) => (name: string) => (name === pkg.package ? of() : general.readPackage(name));
  const roleButton = () => document.querySelector<HTMLButtonElement>('.ad-role-row button')!;
  const saveButton = () => document.querySelector<HTMLButtonElement>('.agent-form button[type=submit]')!;

  it('waits for a pending package read before importing a role, preserving the resolved settings', async () => {
    let finish!: (value: AgentPackage) => void;
    const r = await open(undefined, {
      loadPackages: two,
      readPackage: read(() => new Promise((resolve) => { finish = resolve; })),
    });
    await flushTurns(4);
    await choose(document, 'package', pkg.package);
    expect(roleButton().disabled).toBe(true);
    expect(saveButton().disabled).toBe(true);
    expect(document.querySelector('.ad-from-field .loading')?.textContent).toBe('Loading…');
    await act(async () => finish(pkg));
    expect(roleButton().disabled).toBe(false);
    expect(saveButton().disabled).toBe(false);
    expect(field('model').value).toBe('opus');
    await pick('---\nname: File reviewer\ndescription: File description\n---');
    await until(() => field('name').value === 'File reviewer', 'loaded role after package');
    expect(field('description').value).toBe('File description');
    expect(field('model').value).toBe('opus');
    expect(selectIn(document, 'package')?.textContent).toContain(pkg.package);
    await click(document.querySelector('.agent-form button[type=submit]'));
    expect(r.create).toHaveBeenCalledWith({ from: { package: pkg.package }, name: 'File reviewer', description: 'File description' });
    r.unmount();
  });

  it('keeps package selection unavailable during a role read, and supports it afterwards', async () => {
    const r = await open(undefined, { loadPackages: two, readPackage: read(async () => pkg) });
    await flushTurns(4);
    const original = FileReader.prototype.readAsText;
    let resume!: () => void;
    const spy = vi.spyOn(FileReader.prototype, 'readAsText').mockImplementationOnce(function (this: FileReader, file) {
      resume = () => original.call(this, file);
    });
    try {
      await pick('---\nname: File reviewer\ndescription: File description\n---');
      expect(selectIn(document, 'package')?.disabled).toBe(true);
      expect(saveButton().disabled).toBe(true);
      expect(document.querySelector('.ad-role .nd-note')?.textContent).toBe('Reading…');
      await act(async () => resume());
      await until(() => field('name').value === 'File reviewer', 'loaded role before package');
      expect(selectIn(document, 'package')?.disabled).toBe(false);
      await choose(document, 'package', pkg.package);
      await until(() => field('model').value === 'opus', 'selected package after role');
      // The file is the person's choice: a package picked after keeps it.
      expect(field('name').value).toBe('File reviewer');
      expect(field('description').value).toBe('File description');
      await choose(document, 'package', 'claude');
      expect(field('name').value).toBe('File reviewer');
      expect(field('description').value).toBe('File description');
    } finally {
      spy.mockRestore();
      r.unmount();
    }
  });

  it('unlocks role import if the package read fails', async () => {
    let fail!: (error: Error) => void;
    const r = await open(undefined, {
      loadPackages: two,
      readPackage: read(() => new Promise((_, reject) => { fail = reject; })),
    });
    await flushTurns(4);
    await choose(document, 'package', pkg.package);
    expect(roleButton().disabled).toBe(true);
    await act(async () => fail(new Error('Package unavailable')));
    expect(roleButton().disabled).toBe(false);
    expect(saveButton().disabled).toBe(false);
    expect(document.querySelector('.ad-from-field .form-error')?.textContent).toBe('Package unavailable');
    await pick('---\nname: File reviewer\ndescription: File description\n---');
    await until(() => field('name').value === 'File reviewer', 'loaded role despite package error');
    r.unmount();
  });

  it('unlocks package selection and saving after a role error', async () => {
    const r = await open(undefined, { loadPackages: two, readPackage: read(async () => pkg) });
    await flushTurns(4);
    await pick('---\nname: Invalid\ndescription: 42\n---');
    await until(() => !!document.querySelector('.ad-role [role=alert]'), 'role error');
    expect(selectIn(document, 'package')?.disabled).toBe(false);
    expect(saveButton().disabled).toBe(false);
    await choose(document, 'package', pkg.package);
    await until(() => field('name').value === 'Package reviewer', 'selected package after role error');
    expect(document.querySelector('.ad-role [role=alert]')).toBeNull();
    r.unmount();
  });

  it('does not let a closed dialog’s pending package or file read change a fresh dialog', async () => {
    let finish!: (value: AgentPackage) => void;
    const first = await open(undefined, {
      loadPackages: two, readPackage: read(() => new Promise((resolve) => { finish = resolve; })),
    });
    await flushTurns(4);
    await choose(document, 'package', pkg.package);
    first.unmount();
    const second = await open();
    await flushTurns(4);
    await act(async () => finish(pkg));
    expect(field('name').value).toBe('Claude Code');

    const original = FileReader.prototype.readAsText;
    let resume!: () => void;
    const spy = vi.spyOn(FileReader.prototype, 'readAsText').mockImplementationOnce(function (this: FileReader, file) {
      resume = () => original.call(this, file);
    });
    try {
      await pick('---\nname: Stale reviewer\ndescription: Stale description\n---');
      second.unmount();
      const third = await open();
      await flushTurns(4);
      await act(async () => resume());
      await flushTurns(4);
      expect(field('name').value).toBe('Claude Code');
      expect(field('description').value).toBe('');
      third.unmount();
    } finally {
      spy.mockRestore();
    }
  });

  it('reports invalid files and leaves the form untouched', async () => {
    const r = await open();
    await flushTurns(4);
    const original = field('name').value;
    await pick('---\nname: Broken\ndescription: [not, text]\n---\n');
    await until(() => !!document.querySelector('.agent-form [role=alert]'), 'role error');
    expect(field('name').value).toBe(original);
    expect(field('description').value).toBe('');
    r.unmount();
  });

  it('is not offered when editing', async () => {
    const r = await open({ id: 'a', name: 'Existing', harness: 'claude', access: 'subscription' } as SavedAgent);
    await flushTurns(4);
    expect(document.querySelector('input[type=file]')).toBeNull();
    r.unmount();
  });
});


describe('Markdown front matter', () => {
  it('accepts CRLF, BOM, quoted scalars, comments, other fields and multiline descriptions', async () => {
    await expect(roleFields('\uFEFF---\r\nname: "Research: lead"\r\ndescription: >-\r\n  Reads a brief\r\n  and checks it.\r\ntools: [one, two]\r\n---\r\n# Body')).resolves.toEqual({
      name: 'Research: lead', description: 'Reads a brief and checks it.',
    });
    await expect(roleFields('---\nname: Reviewer # role\ndescription: |-\n  First line\n  Second line\n---')).resolves.toEqual({
      name: 'Reviewer', description: 'First line\nSecond line',
    });
  });
  it('ignores an unsupported metadata tag without converting its value', async () => {
    await expect(roleFields('---\nname: Reviewer\ndescription: Checks changes\nextra: !custom value\n---')).resolves.toEqual({
      name: 'Reviewer', description: 'Checks changes',
    });
  });
  it('accepts the standard explicit string tag on either required field', async () => {
    await expect(roleFields('---\nname: !!str Reviewer\ndescription: !!str 42\n---')).resolves.toEqual({
      name: 'Reviewer', description: '42',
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
    '---\nname: !custom Text\ndescription: Valid\n---',
    '---\n!custom name: Text\ndescription: Valid\n---',
    '---\n!custom\nname: Text\ndescription: Valid\n---',
    '---\nname: A\ndescription: Valid\nextra: [invalid\n---',
    '---\nname: A\ndescription: ' + 'x'.repeat(16385) + '\n---',
  ])('rejects invalid front matter', async (input) => {
    await expect(roleFields(input)).rejects.toThrow();
  });
  it('accepts exactly 64 KiB of ASCII front matter and rejects one more byte', async () => {
    const prefix = 'name: Reviewer\ndescription: Valid\nother: ';
    const boundary = prefix + 'a'.repeat(64 * 1024 - prefix.length);
    await expect(roleFields('---\n' + boundary + '\n---')).resolves.toEqual({
      name: 'Reviewer', description: 'Valid',
    });
    await expect(roleFields('---\n' + boundary + 'a\n---')).rejects.toThrow('The front matter is too large.');
  });

  it('rejects a multiline name even when the description is valid', async () => {
    await expect(roleFields('---\nname: |-\n  First line\n  Second line\ndescription: Valid\n---'))
      .rejects.toThrow('The name must be one line.');
  });

  it('rejects unsuitable extensions and oversized files before reading', async () => {
    await expect(readRoleFile(new File(['---'], 'role.html'))).rejects.toThrow('Markdown');
    await expect(readRoleFile(new File(['x'.repeat(MAX_ROLE_FILE_BYTES + 1)], 'role.md'))).rejects.toThrow('1 MiB');
  });
});
