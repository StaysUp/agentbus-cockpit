// @vitest-environment jsdom
// The agent form (0.7.5): Name, From and Model on show, and the rest behind
// More, in the new form and the edit form.
import { describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { Harness, SavedAgent } from '../types';
import { flush, openMore, render } from './helpers';

const HARNESSES: Harness[] = [
  { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [{ kind: 'subscription', label: 'Claude subscription', models: ['sonnet', 'opus'], any_model: true }] } as Harness,
];
const AGENT: SavedAgent = { id: 'ag_rev', name: 'Reviewer', description: 'Reads diffs', harness: 'claude', access: 'subscription', mode: 'direct', model: 'opus' } as SavedAgent;

const SHOWN = ['Name', 'From', 'Model (optional)'];
const ORDER = [...SHOWN, 'Description (optional)', 'Access', 'Setup', 'Mode', 'Box'];

async function fieldsOf(edit?: SavedAgent, more = true): Promise<string[]> {
  const r = await render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} edit={edit} />);
  await flush();
  if (more) await openMore();
  const set = document.querySelector('.agent-form .ad-set')!;
  const names = Array.from(set.querySelectorAll(':scope > .nd-field > span:first-child, :scope > label > span:first-child, :scope > .nd-field > .ad-role-row > label > span:first-child')).map((s) => s.textContent ?? '');
  r.unmount();
  return names;
}

describe('the agent form', () => {
  it('a new agent shows Name, From and Model; the rest is behind More', async () => {
    expect(await fieldsOf(undefined, false)).toEqual(SHOWN);
    expect(await fieldsOf()).toEqual(ORDER);
  });

  it('an agent on edit: the same order, with its harness alone in the place of From', async () => {
    expect(await fieldsOf(AGENT)).toEqual(ORDER.map((f) => (f === 'From' ? 'Harness' : f)));
  });

  // Every field the save accepts empty says "(optional)" after its name, muted;
  // a required one carries no mark (his word 2026-12-08 19:22).
  it('Name carries no mark; Description and Model say (optional), in both forms', async () => {
    for (const edit of [undefined, AGENT]) {
      const r = await render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} edit={edit} />);
      await flush();
      await openMore();
      const mark = (field: string) => document.querySelector(`.agent-form [name="${field}"]`)!.closest('label, .nd-field')!.querySelector(':scope > span:first-child .field-optional, .ad-role-row .field-optional');
      expect(mark('name')).toBeNull();
      expect(mark('description')?.textContent).toBe('(optional)');
      expect(mark('model')?.textContent).toBe('(optional)');
      expect(mark('model')?.classList.contains('dim')).toBe(true);
      // Model says its default once, in its placeholder.
      const model = document.querySelector('.agent-form [name="model"]')!.closest('label')!;
      expect((model.querySelector('input[name="model"]') as HTMLInputElement).placeholder).toBe("Claude Code's default");
      expect(model.textContent).not.toMatch(/default/i);
      r.unmount();
    }
  });

  it('the Description says what it is for in its placeholder, with no line under it', async () => {
    const r = await render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} />);
    await flush();
    await openMore();
    const desc = document.querySelector('textarea[name="description"]') as HTMLTextAreaElement;
    expect(desc.placeholder).toBe('What it is for, in a few words');
    expect(desc.closest('.nd-field')!.querySelector('.nd-note')).toBeNull();
    r.unmount();
  });
});
