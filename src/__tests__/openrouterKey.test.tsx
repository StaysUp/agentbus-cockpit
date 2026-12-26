// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { Harness } from '../types';
import { click, flush, openMore, render } from './helpers';

// The OpenRouter key of an agent on OpenRouter: set in Models, shown in the
// agent form as set or not.
const row = (root: HTMLElement) => root.querySelector('[data-harness="openrouter"]');

// A link's click as a browser sends it: cancelable, so the cockpit's own
// move replaces the browser's.
async function follow(el: Element | null | undefined) {
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  });
}

describe('The OpenRouter agent form', () => {
  const harnesses: Harness[] = [
    {
      name: 'claude',
      label: 'Claude Code',
      found: true,
      runners: [],
      access: [
        { kind: 'subscription', label: 'Subscription', models: [], any_model: true },
        { kind: 'openrouter', label: 'OpenRouter key', models: ['deepseek/deepseek-v4.1-flash'], any_model: true, key_env: 'OPENROUTER_API_KEY' },
      ],
    } as Harness,
  ];

  it('shows whether the key is set, with no field for it and no key variable field', async () => {
    const createAgent = vi.fn(async () => ({}) as never);
    const onOpenModels = vi.fn();
    let r = await render(
      <AgentsDialog
        loadHarnesses={async () => harnesses}
        createAgent={createAgent}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        secrets={[]}
        onOpenModels={onOpenModels}
      />,
    );
    let container = r.container;
    await flush();
    await openMore();
    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    expect(row(container)).not.toBeNull();
    expect(container.querySelector('details.ad-advanced')).toBeNull();
    expect(container.querySelector('input[name="key_env"]')).toBeNull();
    expect(container.textContent).not.toContain('Advanced');
    expect(row(container)?.querySelector('[data-state]')?.getAttribute('aria-label')).toBe('Not set');
    expect(container.querySelector('input[type="password"]')).toBeNull();
    // The link opens Models; it never submits the agent's form.
    await follow(row(container)?.querySelector('.key-open'));
    expect(onOpenModels).toHaveBeenCalledTimes(1);
    expect(createAgent).not.toHaveBeenCalled();

    // Set, or set but unusable.
    r = await render(
      <AgentsDialog loadHarnesses={async () => harnesses} createAgent={createAgent} updateAgent={vi.fn()} onClose={() => undefined} secrets={[{ name: 'model/openrouter', set: true }]} />,
    );
    container = r.container;
    await flush();
    await openMore();
    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    expect(row(container)).toBeNull();
    r = await render(
      <AgentsDialog
        loadHarnesses={async () => harnesses}
        createAgent={createAgent}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        secrets={[{ name: 'model/openrouter', set: true, unusable: true }]}
      />,
    );
    container = r.container;
    await flush();
    await openMore();
    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    expect(row(container)?.querySelector('[data-state]')?.getAttribute('aria-label')).toContain('Set it again');
  });

  it('keeps the variable an agent saved before names, with no field for it', async () => {
    const updateAgent = vi.fn(async () => ({}) as never);
    const { container } = await render(
      <AgentsDialog
        loadHarnesses={async () => harnesses}
        createAgent={vi.fn()}
        updateAgent={updateAgent}
        onClose={() => undefined}
        secrets={[]}
        edit={{ id: 'a1', name: 'Old', harness: 'claude', access: 'openrouter', model: 'x/y', key_env: 'MY_OR_KEY', created: '', updated: '' } as never}
      />,
    );
    await flush();
    await openMore();
    expect(container.querySelector('input[name="key_env"]')).toBeNull();
    await act(async () => {
      (container.querySelector('form.agent-form') as HTMLFormElement).requestSubmit();
    });
    await flush();
    expect(updateAgent).toHaveBeenCalledWith('a1', { name: 'Old', harness: 'claude', access: 'openrouter', model: 'x/y', key_env: 'MY_OR_KEY', description: '', mode: 'copy' });
  });
});

