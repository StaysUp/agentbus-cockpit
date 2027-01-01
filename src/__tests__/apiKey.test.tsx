// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { signInOf } from '../components/SignInDot';
import { LiveDataSource } from '../data/LiveDataSource';
import { Harness, SecretStatus } from '../types';
import { click, flush, flushTurns, packagesFor, render, unmountAll } from './helpers';

afterEach(unmountAll);

// Fake keys: no one's credential.
const FAKE_ANTH = 'sk-ant-api03-fake0000111122223333';

const NONE: SecretStatus[] = [];
const ANTH_SET: SecretStatus[] = [{ name: 'model/anthropic', set: true, version: '3' }];

describe('The API key agent form', () => {
  const harnesses: Harness[] = [
    {
      name: 'claude',
      label: 'Claude Code',
      found: true,
      runners: [],
      access: [
        { kind: 'subscription', label: 'Claude subscription', models: [], any_model: true },
        { kind: 'api', label: 'Anthropic API key', models: [], any_model: true, key_name: 'anthropic' },
      ],
    } as Harness,
  ];

  it('asks for the Anthropic key when none is stored, starts with no model, and saves access api without it', async () => {
    const createAgent = vi.fn(async () => ({}) as never);
    const { container } = await render(
      <AgentsDialog
        loadHarnesses={async () => harnesses} {...packagesFor(harnesses)}
        createAgent={createAgent}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        secrets={NONE}
        saveSecret={{ put: vi.fn(), onSaved: vi.fn(), onStale: vi.fn() }}
      />,
    );
    await flushTurns(4);
    await click(container.querySelector('[data-access="api"]'));
    await flush();
    expect(container.querySelector('.ad-access input[type="password"]')).not.toBeNull();
    // The access choice reads only "API key"; the key's field says whose.
    expect(container.querySelector('[data-access="api"]')?.textContent).toBe('API key');
    expect(container.querySelector('.ad-key > span')?.textContent).toBe('Anthropic API key');
    expect((container.querySelector('input[name="model"]') as HTMLInputElement).value).toBe('');
    await act(async () => {
      (container.querySelector('form.agent-form') as HTMLFormElement).requestSubmit();
    });
    await flush();
    expect(createAgent).toHaveBeenCalledWith({ from: { package: 'claude' }, access: 'api' });
  });
});

describe('signInOf and API key agents', () => {
  it('says whether the vendor key is set, from the secrets', () => {
    const a = { id: 'a', name: 'x', harness: 'claude', access: 'api', created: '', updated: '' };
    expect(signInOf(a as never, ANTH_SET)?.ok).toBe(true);
    expect(signInOf(a as never, [{ name: 'model/anthropic', set: true, unusable: true }])?.ok).toBe(false);
    expect(signInOf(a as never, NONE)?.ok).toBe(false);
    expect(signInOf(a as never, null)).toBeUndefined();
  });
});

describe('LiveDataSource and the secrets', () => {
  afterEach(() => vi.unstubAllGlobals());
  const BASE = 'http://cockpit.test';

  it('sends a value in the body of a PUT only, with If-None-Match for a new one and If-Match to replace or remove', async () => {
    const seen: { method: string; url: string; headers: Record<string, string>; body?: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        seen.push({ method: init?.method ?? 'GET', url: input, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body as string | undefined });
        if (input.endsWith('/api/v0/secrets')) {
          return new Response(
            JSON.stringify({ secrets: [{ name: 'model/anthropic', set: true, set_at: '2026-12-21T10:00:00Z', set_by: { kind: 'person', key_id: 'key_0123456789abcdef', key_name: 'first key' }, version: '3' }, { bad: 1 }] }),
            { status: 200 },
          );
        }
        if (init?.method === 'PUT') return new Response(JSON.stringify({ name: 'model/anthropic', set: true }), { status: 200, headers: { ETag: '"4"' } });
        return new Response(null, { status: 204 });
      }),
    );
    const src = new LiveDataSource({ baseUrl: BASE });
    const made = await src.putSecret('model/anthropic', FAKE_ANTH);
    await src.putSecret('model/anthropic', FAKE_ANTH, '4');
    await src.removeSecret('model/anthropic', '4');
    const list = await src.listSecrets();
    expect(seen[0]).toMatchObject({ method: 'PUT', url: `${BASE}/api/v0/secrets/model/anthropic`, body: JSON.stringify({ value: FAKE_ANTH }) });
    expect(seen[0].headers['If-None-Match']).toBe('*');
    expect(seen[0].headers['If-Match']).toBeUndefined();
    // The new version, from the ETag.
    expect(made.version).toBe('4');
    expect(seen[1].headers['If-Match']).toBe('"4"');
    expect(seen[1].headers['If-None-Match']).toBeUndefined();
    expect(seen[2]).toMatchObject({ method: 'DELETE', url: `${BASE}/api/v0/secrets/model/anthropic` });
    expect(seen[2].headers['If-Match']).toBe('"4"');
    expect(seen.every((x) => !x.url.includes(FAKE_ANTH))).toBe(true);
    expect(list).toEqual([{ name: 'model/anthropic', set: true, set_at: '2026-12-21T10:00:00Z', set_by: { kind: 'person', key_id: 'key_0123456789abcdef', key_name: 'first key' }, version: '3' }]);
  });

  it("throws the API's words with its status, and reads a 404 list as none", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) =>
        input.endsWith('/api/v0/secrets')
          ? new Response('', { status: 404 })
          : new Response(JSON.stringify({ error: 'version changed' }), { status: 412 }),
      ),
    );
    const src = new LiveDataSource({ baseUrl: BASE });
    expect(await src.listSecrets()).toBeNull();
    await expect(src.putSecret('model/openai', 'x', '1')).rejects.toMatchObject({ message: 'version changed', status: 412 });
  });
});

describe('The provider agent form', () => {
  const harnesses: Harness[] = [
    {
      name: 'opencode',
      label: 'OpenCode',
      found: true,
      runners: [],
      access: [
        { kind: 'openrouter', label: 'OpenRouter key', models: ['deepseek/deepseek-v4.1-flash'], any_model: true, key_env: 'OPENROUTER_API_KEY' },
        { kind: 'xai', label: 'xAI key', models: ['grok-4.7', 'grok-4.6'], any_model: true, key_name: 'xai' },
        { kind: 'ollama', label: 'Local Ollama', models: [], any_model: true },
      ],
    } as Harness,
  ];

  it('asks for no xAI key that is set, starts with its first model, and saves access xai', async () => {
    const createAgent = vi.fn(async () => ({}) as never);
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => harnesses} {...packagesFor(harnesses)} createAgent={createAgent} updateAgent={vi.fn()} onClose={() => undefined} secrets={[{ name: 'model/xai', set: true }]} />,
    );
    await flushTurns(4);
    await click(container.querySelector('[data-access="xai"]'));
    await flush();
    expect(container.querySelector('.ad-key')).toBeNull();
    expect((container.querySelector('input[name="model"]') as HTMLInputElement).value).toBe('grok-4.7');
    await act(async () => {
      (container.querySelector('form.agent-form') as HTMLFormElement).requestSubmit();
    });
    await flush();
    expect(createAgent).toHaveBeenCalledWith({ from: { package: 'opencode' }, access: 'xai', model: 'grok-4.7' });
  });

  it('loads installed Ollama models without a key card or a harness-default placeholder', async () => {
    const createAgent = vi.fn(async () => ({}) as never);
    const loadModels = vi.fn(async (harness: string, access: string): Promise<import('../types').ModelList> => ({
      harness,
      access,
      models: [{ id: 'qwen3.5:14b' }],
      source: 'provider',
      fetched_at: '2026-12-31T18:00:00Z',
    }));
    const { container } = await render(
      <AgentsDialog
        loadHarnesses={async () => harnesses}
        {...packagesFor(harnesses)}
        loadModels={loadModels}
        createAgent={createAgent}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        secrets={[]}
      />,
    );
    await flushTurns(4);
    await click(container.querySelector('[data-access="ollama"]'));
    await flush();

    const model = container.querySelector('input[name="model"]') as HTMLInputElement;
    expect(loadModels).toHaveBeenCalledWith('opencode', 'ollama', false);
    expect(model.placeholder).toBe('a model id');
    expect(container.textContent).toContain('Local Ollama');
    expect(container.textContent).not.toContain('Ollama API key');
    await click(model);
    expect(document.body.querySelector('[role="option"][data-value="qwen3.5:14b"]')).not.toBeNull();
  });

  it('explains when no installed Ollama model supports tool calling', async () => {
    const loadModels = vi.fn(async (harness: string, access: string): Promise<import('../types').ModelList> => ({
      harness,
      access,
      models: [],
      source: 'provider',
    }));
    const { container } = await render(
      <AgentsDialog
        loadHarnesses={async () => harnesses}
        {...packagesFor(harnesses)}
        loadModels={loadModels}
        createAgent={vi.fn(async () => ({}) as never)}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        secrets={[]}
      />,
    );
    await flushTurns(4);
    await click(container.querySelector('[data-access="ollama"]'));
    await flush();
    await click(container.querySelector('input[name="model"]'));

    const menus = document.body.querySelectorAll('[role="listbox"]');
    expect(menus[menus.length - 1]?.textContent).toContain(
      'No installed Ollama models support tool calling. Type a model id above.',
    );
  });

  it('shows an Ollama catalog error instead of the empty-list guidance', async () => {
    const catalogError = 'Ollama catalog could not be reached';
    const loadModels = vi.fn(async (harness: string, access: string): Promise<import('../types').ModelList> => ({
      harness,
      access,
      models: [],
      source: 'provider',
      error: catalogError,
    }));
    const { container } = await render(
      <AgentsDialog
        loadHarnesses={async () => harnesses}
        {...packagesFor(harnesses)}
        loadModels={loadModels}
        createAgent={vi.fn(async () => ({}) as never)}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        secrets={[]}
      />,
    );
    await flushTurns(4);
    await click(container.querySelector('[data-access="ollama"]'));
    await flush();

    await click(container.querySelector('input[name="model"]'));
    const warning = container.querySelector('.ad-models');
    expect(warning?.textContent).toContain(catalogError);
    expect(warning?.querySelector('.ad-models-refresh')?.textContent).toBe('Refresh');
    expect(document.body.textContent).not.toContain(
      'No installed Ollama models support tool calling. Type a model id above.',
    );
  });
});
