// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NewSessionDialog } from '../components/NewSessionDialog';
import { SavedAgent } from '../types';
import { choose, click, render, selectIn, unmountAll } from './helpers';

const agents: SavedAgent[] = [
  { id: 'a', name: 'Chief', harness: 'claude', access: 'subscription', mode: 'direct' },
  { id: 'b', name: 'Builder', harness: 'claude', access: 'subscription', mode: 'copy' },
  { id: 'c', name: 'Legacy', harness: 'claude', access: 'subscription' },
];

afterEach(() => unmountAll());

async function openDialog(initialAgent: string) {
  const onStart = vi.fn();
  const { container } = await render(
    <NewSessionDialog initialAgent={initialAgent} loadAgents={async () => agents} onStart={onStart} onClose={vi.fn()} />
  );
  const dialog = container.querySelector('.session-dialog')!;
  const note = () => dialog.querySelector('[role="status"]')?.textContent;
  return { dialog, note, onStart };
}

describe('where edits land before Start', () => {
  it('updates the note from Direct to Copy and back as the agent changes', async () => {
    const { dialog, note, onStart } = await openDialog('a');
    const picker = selectIn(dialog, 'agent')!;
    expect(note()).toBe('Direct · Its edits land in your folder.');

    await choose(dialog, 'agent', 'b');
    expect(note()).toBe('Copy · Its edits land in a copy of your folder.');
    expect(document.activeElement).toBe(picker);

    await click(picker);
    for (const key of ['ArrowUp', 'Enter']) {
      await act(async () => {
        picker.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
    }
    expect(note()).toBe('Direct · Its edits land in your folder.');
    expect(document.activeElement).toBe(picker);
    expect(onStart).not.toHaveBeenCalled();
  });

  it('shows no mode for an older agent, even after selecting one with a mode', async () => {
    const { dialog, note } = await openDialog('c');
    expect(selectIn(dialog, 'agent')?.value).toBe('c');
    expect(dialog.textContent).not.toMatch(/Direct|Copy|Its edits land/);

    await choose(dialog, 'agent', 'a');
    expect(note()).toBe('Direct · Its edits land in your folder.');
    await choose(dialog, 'agent', 'c');
    expect(dialog.textContent).not.toMatch(/Direct|Copy|Its edits land/);
  });
});
