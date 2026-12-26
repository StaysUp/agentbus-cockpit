// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { ConfirmDialog, DialogBody } from '../components/Dialog';
import { NewSessionDialog } from '../components/NewSessionDialog';
import { FolderInfo, foldersToOffer } from '../data/folders';
import { Harness, SavedAgent } from '../types';
import { click, flush, openMore, render } from './helpers';

it('keeps Tab inside a confirmation while both actions are disabled', async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const r = await render(
    <>
      <button type="button">Behind the dialog</button>
      <ConfirmDialog
        title="Remove agent"
        line="Remove this agent?"
        action="Remove"
        busyAction="Removing…"
        onConfirm={() => pending}
        onClose={() => undefined}
      />
    </>
  );
  try {
    const dialog = r.container.querySelector<HTMLElement>('[role="alertdialog"]')!;
    const confirm = dialog.querySelector<HTMLButtonElement>('.confirm-go')!;
    confirm.focus();
    await click(confirm);
    expect(confirm.disabled).toBe(true);

    // The browser can drop focus when the focused control becomes disabled.
    confirm.blur();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(dialog);

    // jsdom has no layout. Make enabled controls measurable for the trap.
    for (const button of dialog.querySelectorAll('button')) {
      Object.defineProperty(button, 'offsetParent', { value: dialog });
    }
    await act(async () => finish());
    const back = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    dialog.dispatchEvent(back);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(confirm);
  } finally {
    r.unmount();
  }
});

// New session and New agent read as one form: one placeholder on every text
// field, "(optional)" drawn one way, Model's default said once, and the
// mode called Mode. The styles are checked in dialogsCss.test.ts.

const HARNESSES: Harness[] = [
  { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [{ kind: 'subscription', label: 'Claude subscription', models: ['sonnet', 'opus'], any_model: true }] } as Harness,
];
const AGENTS = [{ id: 'claude', name: 'Claude Code', harness: 'claude' } as SavedAgent];

const agentDialog = () =>
  render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} />);
const sessionDialog = () =>
  render(<NewSessionDialog loadAgents={async () => AGENTS} loadHarnesses={async () => HARNESSES} onStart={async () => {}} onClose={() => {}} folders={[{ ref: 'fld_1', name: 'app' }]} />);

const textFields = () => [...document.querySelectorAll<HTMLInputElement>('.new-dialog input[type="text"]')];

it('draws the line above the buttons only while there is more of the fields below', async () => {
  let tell: (seen: { isIntersecting: boolean }[]) => void = () => undefined;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(f: typeof tell) { tell = f; }
    observe() {}
    disconnect() {}
  });
  const r = await render(<DialogBody>fields</DialogBody>);
  const box = r.container.querySelector('.nd-scroll')!;
  expect(box.className).toBe('nd-scroll');
  await act(async () => tell([{ isIntersecting: false }]));
  expect(box.className).toBe('nd-scroll more');
  await act(async () => tell([{ isIntersecting: false }, { isIntersecting: true }]));
  expect(box.className).toBe('nd-scroll');
  r.unmount();
  vi.unstubAllGlobals();
});

describe('both dialogs', () => {
  it('every text field has a placeholder', async () => {
    for (const open of [agentDialog, sessionDialog]) {
      const r = await open();
      await flush();
      await openMore();
      await openMore();
      const fields = textFields();
      expect(fields.length).toBeGreaterThan(1);
      for (const f of fields) expect(f.placeholder, f.name).not.toBe('');
      r.unmount();
    }
  });

  it('mark an optional field one way: a muted "(optional)" after its name, and nowhere else', async () => {
    for (const open of [agentDialog, sessionDialog]) {
      const r = await open();
      await flush();
      await openMore();
      const marks = [...document.querySelectorAll('.new-dialog .field-optional')];
      expect(marks.length).toBeGreaterThan(0);
      for (const m of marks) {
        expect(m.textContent).toBe('(optional)');
        expect(m.classList.contains('dim')).toBe(true);
      }
      // No "(optional)" written into a label's own text.
      const text = [...document.querySelectorAll('.new-dialog label > span:first-child, .new-dialog .nd-field > span:first-child')]
        .map((s) => [...s.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(''))
        .join('|');
      expect(text).not.toContain('optional');
      r.unmount();
    }
    // New session's Name is optional, marked the same way.
    const r = await sessionDialog();
    await flush();
    const name = document.querySelector('.new-dialog input[name="name"]')!.closest('label')!;
    expect(name.querySelector(':scope > span:first-child .field-optional')).not.toBeNull();
    r.unmount();
  });
});

describe('New agent', () => {
  it('says Model’s default once, in its placeholder', async () => {
    const r = await agentDialog();
    await flush();
    await openMore();
    const model = document.querySelector<HTMLInputElement>('.new-dialog input[name="model"]')!;
    const said = [model.placeholder, document.querySelector('.new-dialog')!.textContent ?? ''].join(' ').match(/default/gi) ?? [];
    expect(said.length).toBe(1);
    expect(model.placeholder).toBe("Claude Code's default");
    r.unmount();
  });

  it('calls the mode Mode, with one muted line for the one chosen', async () => {
    const r = await agentDialog();
    await flush();
    await openMore();
    const field = document.querySelector('.new-dialog [data-mode]')!.closest('.nd-field')!;
    expect(field.querySelector(':scope > span:first-child')!.textContent).toBe('Mode');
    expect(field.querySelectorAll('.nd-note').length).toBe(1);
    expect(document.querySelector('.new-dialog')!.textContent).not.toContain('Where it runs');
    r.unmount();
  });

  it('has every field as a plain row, no heading, and a wrong sign-in as a row', async () => {
    const r = await render(
      <AgentsDialog
        loadHarnesses={async () => HARNESSES}
        createAgent={vi.fn()}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        machines={[{ id: 'r1', name: 'mac', machine: 'm1', online: true, harnesses: [{ name: 'claude', found: true, login: 'no' }] } as never]}
      />
    );
    await flush();
    await openMore();
    // Every field a direct row of the form: no group, no heading.
    const set = document.querySelector('.new-dialog .ad-set')!;
    expect([...set.querySelectorAll(':scope > :is(label, .nd-field) > span:first-child, :scope > .nd-field > .ad-role-row > label > span')].map((s) => s.textContent)).toEqual(['Name', 'From', 'Model (optional)', 'Description (optional)', 'Access', 'Setup', 'Mode', 'Box']);
    expect(document.querySelector('.new-dialog .ad-run, .new-dialog .pg-ctl-h, .new-dialog h3')).toBeNull();
    // The sign-in block, a row among the fields: whose, and what is wrong.
    const block = set.querySelector(':scope > .sign-in-row')!;
    expect(block.textContent).toBe("Claude Code's sign-inSign in to Claude Code on mac.");
    expect(block.querySelector('[data-state]')).not.toBeNull();
    r.unmount();
  });
});

describe('the folders to offer', () => {
  it('come newest used first to the nanosecond, one never used last, a missing one never, and the input as it was', () => {
    const f = (name: string, used?: string, extra: Partial<FolderInfo> = {}): FolderInfo => ({ ref: `fld_${name}`, name, ...(used ? { used: `2026-12-24T12:00:${used}` } : {}), ...extra });
    const input = [f('never'), f('whole', '00Z'), f('z', '00.100Z'), f('a', '00.1Z'), f('gone', '09Z', { missing: true }), f('ns_prev', '00.123456788Z'), f('ns_last', '00.123456789Z')];
    const before = [...input];
    expect(foldersToOffer(input).map((x) => x.name)).toEqual(['ns_last', 'ns_prev', 'z', 'a', 'whole', 'never']);
    expect(input).toEqual(before);
  });
});
