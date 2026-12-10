// @vitest-environment jsdom
// Choose the coding tool and access before opening the agent settings.
import { describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { Harness, SavedAgent } from '../types';
import { flush, render } from './helpers';

const HARNESSES: Harness[] = [
  { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [{ kind: 'subscription', label: 'Claude subscription', models: ['sonnet', 'opus'], any_model: true }] } as Harness,
];
const AGENT: SavedAgent = { id: 'ag_rev', name: 'Reviewer', description: 'Reads diffs', harness: 'claude', access: 'subscription', model: 'opus' } as SavedAgent;

const ORDER = ['Coding tool', 'Model access', 'Name', 'Model (optional)', 'Description (optional)'];

async function fieldsOf(edit?: SavedAgent): Promise<string[]> {
  const r = await render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} edit={edit} />);
  await flush();
  const set = document.querySelector('.agent-form .ad-set')!;
  const names = Array.from(set.querySelectorAll(':scope > .nd-field > span:first-child, :scope > .ad-name > label > span:first-child, :scope > .ad-settings > .ad-settings-fields > .nd-field > label > span:first-child')).map((s) => s.textContent ?? '');
  r.unmount();
  return names;
}

describe('the agent form', () => {
  it('puts the coding tool and access before model and profile settings', async () => {
    expect(await fieldsOf()).toEqual(ORDER);
  });

  it('an agent on edit: the same order', async () => {
    expect(await fieldsOf(AGENT)).toEqual(ORDER);
  });

  // Every field the save accepts empty says "(optional)" after its name, muted;
  // a required one carries no mark (his word 2026-12-08 19:22).
  it('Name carries no mark; Description and Model say (optional), in both forms', async () => {
    for (const edit of [undefined, AGENT]) {
      const r = await render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} edit={edit} />);
      await flush();
      const mark = (field: string) => document.querySelector(`.agent-form [name="${field}"]`)!.closest('label')!.querySelector(':scope > span:first-child .field-optional');
      expect(mark('name')).toBeNull();
      expect(mark('description')?.textContent).toBe('(optional)');
      expect(mark('model')?.textContent).toBe('(optional)');
      expect(mark('model')?.classList.contains('dim')).toBe(true);
      // Model offers Default without duplicating it in help text.
      const model = document.querySelector('.agent-form [name="model"]')!.closest('label')!;
      expect(model.querySelector('button[name="model"] .cs-v')?.textContent).toBe(edit?.model ?? 'Default');
      r.unmount();
    }
  });

  it('the Description says what it is for in its placeholder, with no line under it', async () => {
    const r = await render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} />);
    await flush();
    const desc = document.querySelector('input[name="description"]') as HTMLInputElement;
    expect(desc.placeholder).toBe('What it is for, in a few words');
    expect(desc.closest('label')!.querySelector('.nd-note')).toBeNull();
    r.unmount();
  });
});
