// @vitest-environment jsdom
// Editing or removing a saved agent sends its read version in If-Match, and
// a 412 tells the person it changed elsewhere and offers to reload (#207).
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsColumn } from '../components/AgentsColumn';
import { AgentsDialog } from '../components/AgentsDialog';
import { LiveDataSource } from '../data/LiveDataSource';
import { AgentFields, Harness, SavedAgent } from '../types';
import { click, flush, render, unmountAll } from './helpers';

const HARNESSES: Harness[] = [
  {
    name: 'claude',
    label: 'Claude Code',
    found: true,
    access: [{ kind: 'subscription', label: 'Subscription', models: ['sonnet', 'opus'], any_model: true }],
  },
];

const AGENT_V1: SavedAgent = {
  id: 'ag_1',
  name: 'Reviewer',
  harness: 'claude',
  access: 'subscription',
  model: 'sonnet',
  mode: 'copy',
  home: 'person',
  version: '17',
};

const AGENT_V2: SavedAgent = {
  ...AGENT_V1,
  name: 'Reviewer (updated)',
  model: 'opus',
  version: '18',
};

const CONFLICT_WORDS = 'The agent changed since the version in If-Match was read. GET it again and apply your change to what is there now.';

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
});

describe('LiveDataSource agent If-Match', () => {
  it('sends quoted If-Match on PUT and DELETE when version is given, omits it when absent, and attaches status on 412', async () => {
    const seen: Array<{ method: string; path: string; ifMatch: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : (input as Request).url);
      const h = new Headers(init?.headers);
      seen.push({ method: init?.method ?? 'GET', path: url.pathname, ifMatch: h.get('If-Match') });
      if (init?.method === 'PUT' && h.get('If-Match') === '"16"') {
        return new Response(JSON.stringify({ error: CONFLICT_WORDS }), { status: 412 });
      }
      if (init?.method === 'PUT') {
        return new Response(JSON.stringify({ ...AGENT_V1, version: '18' }), { status: 200, headers: { ETag: '"18"' } });
      }
      if (init?.method === 'DELETE' && h.get('If-Match') === '"16"') {
        return new Response(JSON.stringify({ error: CONFLICT_WORDS }), { status: 412 });
      }
      if (init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({ ...AGENT_V1, version: undefined }), { status: 200, headers: { ETag: '"19"' } });
    });

    const src = new LiveDataSource({ baseUrl: 'http://127.0.0.1:8787', token: 'tok' });
    const fields: AgentFields = { name: 'Reviewer', harness: 'claude', access: 'subscription', mode: 'copy' };

    await src.updateAgent('ag_1', fields, '17');
    await src.updateAgent('ag_1', fields);
    await expect(src.updateAgent('ag_1', fields, '16')).rejects.toMatchObject({ message: CONFLICT_WORDS, status: 412 });

    await src.removeAgent('ag_1', '17');
    await src.removeAgent('ag_1');
    await expect(src.removeAgent('ag_1', '16')).rejects.toMatchObject({ message: CONFLICT_WORDS, status: 412 });

    const fetched = await src.getAgent('ag_1');
    expect(fetched.version).toBe('19');

    expect(seen).toEqual([
      { method: 'PUT', path: '/api/v0/agents/ag_1', ifMatch: '"17"' },
      { method: 'PUT', path: '/api/v0/agents/ag_1', ifMatch: null },
      { method: 'PUT', path: '/api/v0/agents/ag_1', ifMatch: '"16"' },
      { method: 'DELETE', path: '/api/v0/agents/ag_1', ifMatch: '"17"' },
      { method: 'DELETE', path: '/api/v0/agents/ag_1', ifMatch: null },
      { method: 'DELETE', path: '/api/v0/agents/ag_1', ifMatch: '"16"' },
      { method: 'GET', path: '/api/v0/agents/ag_1', ifMatch: null },
    ]);
  });
});

describe('AgentsDialog 412 handling', () => {
  it('sends the opened version, shows conflict with Reload on 412, and saves with the reloaded version', async () => {
    let current = AGENT_V2;
    const updateAgent = vi.fn(async (_id: string, f: AgentFields, version?: string) => {
      if (version !== current.version) {
        throw Object.assign(new Error(CONFLICT_WORDS), { status: 412 });
      }
      current = { ...current, ...f, version: '19' };
      return current;
    });
    const reloadAgent = vi.fn(async () => current);
    const onChanged = vi.fn();
    const onClose = vi.fn();

    const { container } = await render(
      <AgentsDialog
        loadHarnesses={async () => HARNESSES}
        createAgent={vi.fn()}
        updateAgent={updateAgent}
        reloadAgent={reloadAgent}
        edit={AGENT_V1}
        onChanged={onChanged}
        onClose={onClose}
      />,
    );
    await flush();

    const nameInput = container.querySelector('input[name="name"]') as HTMLInputElement;
    await type(nameInput, 'Reviewer local edit');
    await click(container.querySelector('.ad-save')!);
    await flush();

    // First save sent the opened version ("17") and was refused with 412.
    expect(updateAgent).toHaveBeenCalledTimes(1);
    expect(updateAgent.mock.calls[0][2]).toBe('17');
    expect(onClose).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain(CONFLICT_WORDS);
    expect(container.querySelector('.ad-stale')?.textContent).toContain('Changed elsewhere');

    // Reload pulls the newer agent (v18), replaces the form, and clears the conflict.
    const reloadBtn = container.querySelector('.ad-reload') as HTMLButtonElement;
    expect(reloadBtn).toBeTruthy();
    await click(reloadBtn);
    await flush();

    expect(reloadAgent).toHaveBeenCalledWith('ag_1');
    expect((container.querySelector('input[name="name"]') as HTMLInputElement).value).toBe('Reviewer (updated)');
    expect(container.querySelector('.ad-stale')).toBeNull();

    // Next save sends the reloaded version ("18") and succeeds.
    await click(container.querySelector('.ad-save')!);
    await flush();

    expect(updateAgent).toHaveBeenCalledTimes(2);
    expect(updateAgent.mock.calls[1][2]).toBe('18');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('AgentsColumn remove If-Match', () => {
  it('passes the agent version to onRemoveAgent and shows the 412 error in the confirm dialog', async () => {
    const onRemoveAgent = vi.fn(async (_id: string, _version?: string) => {
      throw Object.assign(new Error(CONFLICT_WORDS), { status: 412 });
    });

    const { container } = await render(
      <AgentsColumn
        agents={[AGENT_V1]}
        selectedAgentId="ag_1"
        onSelectAgent={() => {}}
        onRemoveAgent={onRemoveAgent}
      />,
    );

    await click(container.querySelector('.ag-remove')!);
    await flush();
    await click(container.querySelector('.ag-remove-ask .confirm-go')!);
    await flush();

    expect(onRemoveAgent).toHaveBeenCalledWith('ag_1', '17');
    expect(container.querySelector('.ag-remove-ask')?.textContent).toContain(CONFLICT_WORDS);
  });
});
