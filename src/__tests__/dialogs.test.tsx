// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { ConfirmDialog } from '../components/Dialog';
import { cleanPath, NewSessionDialog } from '../components/NewSessionDialog';
import { RECENT_KEEP, recentFromSessions } from '../data/folders';
import { Harness, SavedAgent, SessionSummary } from '../types';
import { click, flush, render } from './helpers';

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
  render(<NewSessionDialog loadAgents={async () => AGENTS} loadHarnesses={async () => HARNESSES} onStart={async () => {}} onClose={() => {}} recentFolders={() => ['/w/app']} />);

const textFields = () => [...document.querySelectorAll<HTMLInputElement>('.new-dialog input[type="text"]')];

describe('both dialogs', () => {
  it('every text field has a placeholder', async () => {
    for (const open of [agentDialog, sessionDialog]) {
      const r = await open();
      await flush();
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
    const model = document.querySelector<HTMLInputElement>('.new-dialog input[name="model"]')!;
    const said = [model.placeholder, document.querySelector('.new-dialog')!.textContent ?? ''].join(' ').match(/default/gi) ?? [];
    expect(said.length).toBe(1);
    expect(model.placeholder).toBe("Claude Code's default");
    r.unmount();
  });

  it('calls the mode Mode, with one muted line for the one chosen', async () => {
    const r = await agentDialog();
    await flush();
    const field = document.querySelector('.new-dialog [data-mode]')!.closest('.nd-field')!;
    expect(field.querySelector(':scope > span:first-child')!.textContent).toBe('Mode');
    expect(field.querySelectorAll('.nd-note').length).toBe(1);
    expect(document.querySelector('.new-dialog')!.textContent).not.toContain('Where it runs');
    r.unmount();
  });

  it('has Harness, Access and Model as plain rows after Mode, no heading, and the sign-in block as a row', async () => {
    const r = await render(
      <AgentsDialog
        loadHarnesses={async () => HARNESSES}
        createAgent={vi.fn()}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        machines={[{ id: 'r1', name: 'mac', machine: 'm1', online: true, harnesses: [{ name: 'claude', found: true, login: 'yes' }] } as never]}
      />
    );
    await flush();
    // Every field a direct row of the form: no group, no heading.
    const set = document.querySelector('.new-dialog .ad-set')!;
    expect([...set.querySelectorAll(':scope > :is(label, .nd-field) > span:first-child')].map((s) => s.textContent)).toEqual(['Name', 'Description (optional)', 'Mode', 'Setup', 'Harness', 'Access', 'Model (optional)']);
    expect(document.querySelector('.new-dialog .ad-run, .new-dialog .pg-ctl-h, .new-dialog h3')).toBeNull();
    // The sign-in block: the tool's name, its state, where; a row among the fields.
    const block = set.querySelector(':scope > .connect-step.own-signin')!;
    expect(block.querySelector('.cs-name > b')!.textContent).toBe('Claude Code');
    expect(block.querySelector('.cs-status')!.textContent).toBe('signed in');
    expect(block.querySelector('.cs-until')!.textContent).toBe('on mac');
    r.unmount();
  });
});

describe('recent folders', () => {
  const s = (folder: string, started: string, extra: Partial<SessionSummary> = {}) => ({ folder, started, agent: 'claude', ...extra });

  it('come only from sessions the person started: never an asked session’s or a command’s folder', () => {
    const list = recentFromSessions(
      [
        s('/Users/me/app', '2026-12-09T10:00:00Z'),
        s('/private/tmp/run/149', '2026-12-09T11:00:00Z', { origin: { kind: 'asked', session: 'p', turn: 't' } }),
        s('/private/tmp/run/134', '2026-12-09T12:00:00Z', { agent: 'shell', first_agent: 'shell' }),
        s('/Users/me/.local/share/agentbus-copies/ws_0123456789abcdef', '2026-12-09T13:00:00Z'),
      ],
      (p) => p
    );
    expect(list).toEqual(['/Users/me/app']);
  });

  it('orders newest first to the nanosecond, preserves input order on equal instants, and leaves input unchanged', () => {
    const at = (t: string) => `2026-12-24T12:00:${t}`;
    // Supplied oldest first; equal-instant .100Z precedes .1Z with reverse alphabetical folder names.
    const input = [
      s('/work/whole', at('00Z')),
      s('/work/z', at('00.100Z')),
      s('/work/a', at('00.1Z')),
      s('/work/twelve', at('00.12Z')),
      s('/work/ns_prev', at('00.123456788Z')),
      s('/work/ns_last', at('00.123456789Z')),
    ];
    const before = [...input];
    expect(recentFromSessions(input, cleanPath)).toEqual([
      '/work/ns_last',
      '/work/ns_prev',
      '/work/twelve',
      '/work/z',
      '/work/a',
      '/work/whole',
    ]);
    expect(input.length).toBe(before.length);
    expect(input.every((x, i) => x === before[i])).toBe(true);
  });

  it('keeps the newest eligible spelling of a duplicate path and preserves eligibility and machine filters', () => {
    const at = (t: string) => `2026-12-24T12:00:${t}`;
    const machineOf = (w: string) => ({ ws_1: 'm1', ws_2: 'm2' }[w]);
    const list = recentFromSessions(
      [
        s('/work/Base', at('00Z'), { workspace: 'ws_1' }),
        s('/work/App', at('00.1Z'), { workspace: 'ws_1' }),
        s('/work/App/', at('00.12Z'), { workspace: 'ws_1' }),
        s('/work/App//', at('00.5Z'), { workspace: 'ws_1', origin: { kind: 'asked', session: 'p', turn: 't' } }),
        s('/work/App/.', at('00.6Z'), { workspace: 'ws_1', agent: 'shell', first_agent: 'shell' }),
        s('/work/./App', at('00.7Z'), { workspace: 'ws_2' }),
        s('/Users/me/.local/share/agentbus-copies/ws_0123456789abcdef', at('00.8Z'), { workspace: 'ws_1' }),
        s('', at('00.9Z'), { workspace: 'ws_1' }),
      ],
      cleanPath,
      'm1',
      machineOf
    );
    expect(list).toEqual(['/work/App/', '/work/Base']);
  });

  it('keeps at most RECENT_KEEP newest folders across mixed fractional precisions', () => {
    const at = (t: string) => `2026-12-24T12:00:${t}`;
    const input = [
      s('/work/f01', at('00Z')),
      s('/work/f02', at('00.05Z')),
      s('/work/f03', at('00.1Z')),
      s('/work/f04', at('00.12Z')),
      s('/work/f05', at('00.123456788Z')),
      s('/work/f06', at('00.123456789Z')),
      s('/work/f07', at('00.2Z')),
      s('/work/f08', at('00.25Z')),
      s('/work/f09', at('00.3Z')),
      s('/work/f10', at('00.35Z')),
      s('/work/f11', at('00.4Z')),
      s('/work/f12', at('00.45Z')),
    ];
    const list = recentFromSessions(input, cleanPath);
    expect(list.length).toBe(RECENT_KEEP);
    expect(list).toEqual([
      '/work/f12',
      '/work/f11',
      '/work/f10',
      '/work/f09',
      '/work/f08',
      '/work/f07',
      '/work/f06',
      '/work/f05',
      '/work/f04',
      '/work/f03',
    ]);
  });
});
