// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { Harness } from '../types';
import { click, flush, flushTurns, packagesFor, render } from './helpers';

// The OpenRouter key of an agent on OpenRouter: its field shows in the form only
// while none is stored, or the one stored cannot be used.
const row = (root: HTMLElement) => root.querySelector('[data-secret="model/openrouter"]');
const saveSecret = { put: vi.fn(), onSaved: vi.fn(), onStale: vi.fn() };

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

  it('asks for the key only when it is missing, and has no key variable field', async () => {
    const createAgent = vi.fn(async () => ({}) as never);
    let r = await render(
      <AgentsDialog
        loadHarnesses={async () => harnesses} {...packagesFor(harnesses)}
        createAgent={createAgent}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        secrets={[]}
        saveSecret={saveSecret}
      />,
    );
    let container = r.container;
    await flushTurns(4);
    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    expect(row(container)).not.toBeNull();
    expect(container.querySelector('details.ad-advanced')).toBeNull();
    expect(container.querySelector('input[name="key_env"]')).toBeNull();
    expect(container.textContent).not.toContain('Advanced');
    expect(row(container)!.querySelector('span')!.textContent).toBe('OpenRouter key');
    expect(row(container)!.querySelector<HTMLInputElement>('input[type="password"]')!.placeholder).toBe('sk-or-…');
    expect(row(container)!.querySelector('.form-warn')).toBeNull();

    // Set, or set but unusable.
    r = await render(
      <AgentsDialog loadHarnesses={async () => harnesses} {...packagesFor(harnesses)} createAgent={createAgent} updateAgent={vi.fn()} onClose={() => undefined} secrets={[{ name: 'model/openrouter', set: true }]} />,
    );
    container = r.container;
    await flushTurns(4);
    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    expect(row(container)).toBeNull();
    r = await render(
      <AgentsDialog
        loadHarnesses={async () => harnesses} {...packagesFor(harnesses)}
        createAgent={createAgent}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        secrets={[{ name: 'model/openrouter', set: true, unusable: true }]}
      />,
    );
    container = r.container;
    await flushTurns(4);
    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    expect(row(container)!.querySelector('.form-warn')!.textContent).toBe('It cannot be used. Set it again.');
  });

  it('keeps the variable an agent saved before names, with no field for it', async () => {
    const updateAgent = vi.fn(async () => ({}) as never);
    const { container } = await render(
      <AgentsDialog
        loadHarnesses={async () => harnesses} {...packagesFor(harnesses)}
        createAgent={vi.fn()}
        updateAgent={updateAgent}
        onClose={() => undefined}
        secrets={[]}
        edit={{ id: 'a1', name: 'Old', harness: 'claude', access: 'openrouter', model: 'x/y', key_env: 'MY_OR_KEY', created: '', updated: '' } as never}
      />,
    );
    await flushTurns(4);
    expect(container.querySelector('input[name="key_env"]')).toBeNull();
    await act(async () => {
      (container.querySelector('form.agent-form') as HTMLFormElement).requestSubmit();
    });
    await flush();
    expect(updateAgent).toHaveBeenCalledWith('a1', { name: 'Old', harness: 'claude', access: 'openrouter', model: 'x/y', key_env: 'MY_OR_KEY', description: '' });
  });
});

