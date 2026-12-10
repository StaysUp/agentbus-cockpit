// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { NewSessionDialog } from '../components/NewSessionDialog';
import { recentFromSessions } from '../data/folders';
import { Harness, SavedAgent, SessionSummary } from '../types';
import { click, flush, render } from './helpers';

// New session and New agent read as one form: one placeholder on every text
// field, "(optional)" drawn one way, Model's default said once, and the
// mode help shared. The styles are checked in dialogsCss.test.ts.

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
  it('shows the defaults while Agent settings is collapsed and the field when expanded', async () => {
    const r = await agentDialog();
    await flush();
    const toggle = document.querySelector('.ad-settings-toggle')!;
    const settings = document.querySelector<HTMLElement>('.ad-settings-fields')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(settings.hidden).toBe(true);
    const name = document.querySelector<HTMLInputElement>('.agent-form input[name="name"]')!;
    expect(name.value).toBe('Claude Code');
    expect(name.closest('[hidden]')).toBeNull();
    const summary = document.getElementById(toggle.getAttribute('aria-describedby')!)!;
    expect([...summary.querySelectorAll('.ad-summary-label')].map((s) => s.textContent)).toEqual(['Model', 'Workspace mode']);
    expect([...summary.querySelectorAll('strong')].map((s) => s.textContent)).toEqual(['Default', 'Direct']);

    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(settings.hidden).toBe(false);
    const model = document.querySelector('.new-dialog button[name="model"] .cs-v');
    expect(model?.textContent).toBe('Default');
    expect((document.querySelector('.new-dialog')?.textContent?.match(/default/gi) ?? []).length).toBe(1);
    r.unmount();
  });

  it('labels the Workspace mode and gives the selected mode one help line', async () => {
    const r = await agentDialog();
    await flush();
    await click(document.querySelector('.ad-settings-toggle'));
    const field = document.querySelector('.new-dialog [data-mode]')!.closest('.nd-field')!;
    expect(field.querySelector(':scope > span:first-child')!.textContent).toBe('Workspace mode');
    expect(field.querySelectorAll('.nd-note').length).toBe(1);
    expect(document.querySelector('.new-dialog')!.textContent).not.toContain('Where it runs');
    r.unmount();
  });

  it('groups Model access with sign-in and keeps the field order', async () => {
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
    // The setup fields stay outside the disclosure.
    const set = document.querySelector('.new-dialog .ad-set')!;
    expect([...set.querySelectorAll(':scope > .nd-field > span:first-child, :scope > .ad-name > label > span:first-child')].map((s) => s.textContent)).toEqual(['Coding tool', 'Model access', 'Name']);
    expect(document.querySelector('.new-dialog .ad-run, .new-dialog .pg-ctl-h, .new-dialog h3')).toBeNull();
    expect(set.querySelector('[data-harness="claude"] img')?.getAttribute('alt')).toBe('');
    // Model access is grouped with the tool and machine sign-in.
    const block = set.querySelector(':scope > .ad-access .connect-step.own-signin')!;
    expect(block.querySelector('.cs-name > b')!.textContent).toBe('Claude Code');
    expect(block.querySelector('.cs-until')!.textContent).toBe('on mac');
    expect(block.querySelector('.cs-status')!.textContent).toBe('signed in');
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
});
