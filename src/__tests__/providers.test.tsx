// @vitest-environment jsdom
// Custom OpenAI-compatible providers: the Models dialog creates one (with an
// optional key), the agent form receives it as an access option, the API
// client talks to /api/v0/providers, and a refusal is shown in the API's
// own words.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelsPage } from '../components/ModelsPage';
import { SecretsApi } from '../components/SecretField';
import { LiveDataSource } from '../data/LiveDataSource';
import { ProvidersApi, withProviders } from '../data/providers';
import { DataSource, Harness, ProviderInfo, ProviderPut, SecretStatus } from '../types';
import { choose, click, flush, render, unmountAll } from './helpers';

function fakeSecrets(start: SecretStatus[] = []) {
  const kept = new Map(start.map((s) => [s.name, { ...s }]));
  let n = 10;
  const refuse = (status: number, words: string) => Object.assign(new Error(words), { status });
  const api: SecretsApi = {
    list: vi.fn(async () => [...kept.values()].map((s) => ({ ...s }))),
    put: vi.fn(async (name: string, _value: string, version?: string) => {
      const cur = kept.get(name);
      if (version === undefined && cur) throw refuse(412, 'secret already set');
      if (version !== undefined && cur?.version !== version) throw refuse(412, 'version changed');
      const st: SecretStatus = { name, set: true, version: String(++n) };
      kept.set(name, st);
      return st;
    }),
    remove: vi.fn(async (name: string, version: string) => {
      if (kept.get(name)?.version !== version) throw refuse(412, 'version changed');
      kept.delete(name);
    }),
  };
  return { api, kept };
}

function fakeProviders(start: ProviderInfo[] = []) {
  const store = new Map(start.map((e) => [e.name, { ...e }]));
  const refuse = (status: number, words: string) => Object.assign(new Error(words), { status });
  const api: ProvidersApi = {
    list: vi.fn(async () => [...store.values()].map((e) => ({ ...e }))),
    put: vi.fn(async (name: string, f: ProviderPut) => {
      if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) throw refuse(400, 'provider name must match');
      if (!f.label.trim()) throw refuse(400, 'provider label must not be empty');
      if (!/^https?:\/\/\S+$/.test(f.url)) throw refuse(400, 'provider url must have a host');
      const ep: ProviderInfo = { name, label: f.label, url: f.url, ...(f.models?.length ? { models: f.models } : {}) };
      store.set(name, ep);
      return ep;
    }),
    remove: vi.fn(async (name: string) => {
      if (!store.has(name)) throw refuse(404, `no such provider: ${name}`);
      store.delete(name);
    }),
  };
  return { api, store };
}

async function type(input: HTMLInputElement | null, value: string) {
  if (!input) throw new Error('no field');
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const field = (c: HTMLElement, name: string) => c.querySelector(`input[name="${name}"]`) as HTMLInputElement | null;
const keyField = (c: HTMLElement) => c.querySelector('[role="dialog"] input[type="password"]') as HTMLInputElement | null;
const saveButton = (c: HTMLElement) => c.querySelector('[role="dialog"] .key-save') as HTMLButtonElement | null;

async function submit(c: HTMLElement) {
  await act(async () => {
    c.querySelector('[role="dialog"]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
}

async function page(api: SecretsApi, providersApi?: ProvidersApi) {
  window.history.replaceState(null, '', '/models');
  const r = await render(<ModelsPage api={api} providersApi={providersApi} nav={{}} />);
  await flush();
  return r.container;
}

async function openCustom(c: HTMLElement) {
  await click(c.querySelector('.new-model'));
  await choose(c, 'vendor', 'Custom provider');
  await flush();
}

afterEach(() => {
  unmountAll();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('creating a custom provider from the Models dialog', () => {
  it('offers + New when every built-in key is set, if providers are supported', async () => {
    const all: SecretStatus[] = ['anthropic', 'openai', 'gemini', 'openrouter', 'xai'].map((v) => ({
      name: `model/${v}`,
      set: true,
      version: '1',
    }));
    const { api } = fakeSecrets(all);
    const { api: providers } = fakeProviders();
    const withProvidersApi = await page(api, providers);
    expect(withProvidersApi.querySelector('.new-model')).not.toBeNull();
    expect(withProvidersApi.querySelector('.new-model')?.getAttribute('aria-label')).toBe('New model key');

    unmountAll();
    const without = await page(api);
    expect(without.querySelector('.new-model')).toBeNull();
  });

  it('offers Custom provider only when the source keeps providers', async () => {
    const { api } = fakeSecrets([{ name: 'model/openrouter', set: true, version: '1' }]);
    const c = await page(api);
    await click(c.querySelector('.new-model'));
    await click(c.querySelector('button[name="vendor"]'));
    const values = [...document.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'));
    expect(values).not.toContain('Custom provider');
    expect(values).toContain('anthropic');
  });

  it('adds a local provider without a key, sending name, label, url and models', async () => {
    const { api, kept } = fakeSecrets();
    const { api: providers } = fakeProviders();
    const c = await page(api, providers);
    await openCustom(c);
    await type(field(c, 'pv-name'), 'ollama');
    await type(field(c, 'pv-label'), 'Ollama');
    await type(field(c, 'pv-url'), 'http://localhost:11434');
    await type(field(c, 'pv-models'), 'llama3, qwen2.5');
    expect(saveButton(c)?.disabled).toBe(false);
    await submit(c);
    expect(providers.put).toHaveBeenCalledWith('ollama', {
      label: 'Ollama',
      url: 'http://localhost:11434',
      models: ['llama3', 'qwen2.5'],
    });
    expect(api.put).not.toHaveBeenCalled();
    expect(kept.size).toBe(0);
  });

  it('sends the key with the provider when one is typed', async () => {
    const { api } = fakeSecrets();
    const { api: providers } = fakeProviders();
    const c = await page(api, providers);
    await openCustom(c);
    await type(field(c, 'pv-name'), 'ollama');
    await type(field(c, 'pv-label'), 'Ollama');
    await type(field(c, 'pv-url'), 'http://localhost:11434');
    await type(keyField(c), 'sk-xxx');
    await submit(c);
    expect(providers.put).toHaveBeenCalledWith('ollama', {
      label: 'Ollama',
      url: 'http://localhost:11434',
      secret: 'sk-xxx',
    });
  });

  it('holds Save until the name, label and URL are valid, and sends nothing invalid', async () => {
    const { api } = fakeSecrets();
    const { api: providers } = fakeProviders();
    const c = await page(api, providers);
    await openCustom(c);
    expect(saveButton(c)?.disabled).toBe(true);
    await type(field(c, 'pv-name'), 'Ollama Local');
    await type(field(c, 'pv-label'), 'Ollama');
    await type(field(c, 'pv-url'), 'localhost:11434');
    expect(c.textContent).toContain('Small letters, digits, - and _, 1 to 64.');
    expect(c.textContent).toContain('A URL, such as http://localhost:11434.');
    expect(saveButton(c)?.disabled).toBe(true);
    await submit(c);
    expect(providers.put).not.toHaveBeenCalled();

    await type(field(c, 'pv-name'), 'ollama');
    await type(field(c, 'pv-url'), 'http://localhost:11434');
    await type(field(c, 'pv-label'), '');
    expect(saveButton(c)?.disabled).toBe(true);
    await type(field(c, 'pv-label'), 'Ollama');
    expect(saveButton(c)?.disabled).toBe(false);
    await submit(c);
    expect(providers.put).toHaveBeenCalledTimes(1);
    expect(providers.put).toHaveBeenCalledWith('ollama', { label: 'Ollama', url: 'http://localhost:11434' });
    // A blank name never becomes the provider name.
    expect(providers.put).not.toHaveBeenCalledWith('Custom provider', expect.anything());
  });

  it("shows a refused save in the API's own words and keeps the fields", async () => {
    const { api } = fakeSecrets();
    const { api: providers } = fakeProviders();
    providers.put = vi.fn(async () => {
      throw Object.assign(new Error('provider url must have a host'), { status: 400 });
    });
    const c = await page(api, providers);
    await openCustom(c);
    await type(field(c, 'pv-name'), 'ollama');
    await type(field(c, 'pv-label'), 'Ollama');
    await type(field(c, 'pv-url'), 'http://localhost:11434');
    await type(keyField(c), 'sk-xxx');
    await submit(c);
    expect(c.querySelector('[role="dialog"] .form-error')?.textContent).toContain('must have a host');
    expect(field(c, 'pv-name')?.value).toBe('ollama');
    expect(field(c, 'pv-url')?.value).toBe('http://localhost:11434');
    expect(keyField(c)?.value).toBe('');
  });

  it('never sends the provider key or URL from the browser directly', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { api } = fakeSecrets();
    const { api: providers } = fakeProviders();
    providers.models = vi.fn(async () => ['llama3']);
    const c = await page(api, providers);
    await openCustom(c);
    await type(field(c, 'pv-name'), 'ollama');
    await type(field(c, 'pv-url'), 'http://localhost:11434');
    await type(keyField(c), 'sk-secret-key');
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(providers.models).toHaveBeenCalledWith('ollama');
  });

  it('suggests the service models and fills a multi-value list item by item', async () => {
    const { api } = fakeSecrets();
    const { api: providers } = fakeProviders();
    providers.models = vi.fn(async () => ['llama3', 'llama3:8b', 'qwen2.5']);
    const c = await page(api, providers);
    await openCustom(c);
    await type(field(c, 'pv-name'), 'ollama');
    await flush();
    expect(providers.models).toHaveBeenCalledWith('ollama');
    const input = field(c, 'pv-models')!;
    await act(async () => input.focus());
    await flush();
    const menu = () => document.querySelector('[role="listbox"]');
    const values = () => [...menu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'));
    expect(values()).toEqual(['llama3', 'llama3:8b', 'qwen2.5']);
    await type(input, 'llama3, qw');
    await flush();
    expect(values()).toEqual(['qwen2.5']);
    await click(menu()!.querySelector('[data-value="qwen2.5"]'));
    await flush();
    expect(input.value).toBe('llama3, qwen2.5');
  });
});

describe('removing a custom provider key', () => {
  it('removes the provider through the providers route and lets a refusal show', async () => {
    const { api, kept } = fakeSecrets([{ name: 'model/ollama', set: true, version: '5' }]);
    const { api: providers, store } = fakeProviders([{ name: 'ollama', label: 'Ollama', url: 'http://localhost:11434' }]);
    (providers.remove as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => {
      throw Object.assign(new Error('provider is in use'), { status: 409 });
    });
    const c = await page(api, providers);
    await click(c.querySelector('[data-secret="model/ollama"] .act-remove'));
    await click(document.querySelector('.confirm-go'));
    await flush();
    expect(providers.remove).toHaveBeenCalledWith('ollama');
    expect(api.remove).not.toHaveBeenCalled();
    expect(document.querySelector('.confirm-refused')?.textContent).toContain('provider is in use');
    expect(kept.has('model/ollama')).toBe(true);

    (providers.remove as ReturnType<typeof vi.fn>).mockImplementationOnce(async (name: string) => {
      kept.delete(`model/${name}`);
      store.delete(name);
    });
    await click(document.querySelector('.confirm-go'));
    await flush();
    expect(c.querySelector('[data-secret="model/ollama"]')).toBeNull();
  });

  it('removes a built-in key through the secrets route only', async () => {
    const { api } = fakeSecrets([{ name: 'model/gemini', set: true, version: '5' }]);
    const { api: providers } = fakeProviders();
    const c = await page(api, providers);
    await click(c.querySelector('[data-secret="model/gemini"] .act-remove'));
    await click(document.querySelector('.confirm-go'));
    await flush();
    expect(api.remove).toHaveBeenCalledWith('model/gemini', '5');
    expect(providers.remove).not.toHaveBeenCalled();
  });
});

describe('custom providers in the agent form', () => {
  it('adds each provider as an access option that accepts any model id', () => {
    const hs: Harness[] = [
      {
        name: 'opencode',
        label: 'OpenCode',
        found: true,
        access: [{ kind: 'xai', label: 'xAI API key', models: ['grok'], any_model: true, key_name: 'xai' }],
      },
      { name: 'claude', label: 'Claude Code', found: true, access: [{ kind: 'subscription', label: 'Claude subscription', models: ['sonnet'] }] },
    ];
    const out = withProviders(hs, [
      { name: 'xai', label: 'Existing xAI', url: 'https://x.test' },
      { name: 'ollama', label: 'Ollama', url: 'http://localhost:11434', models: ['llama3'] },
    ]);
    expect(out[0].access).toEqual([
      { kind: 'xai', label: 'xAI API key', models: ['grok'], any_model: true, key_name: 'xai' },
      { kind: 'ollama', label: 'Ollama', models: ['llama3'], any_model: true, disabled: false },
    ]);
    expect(out[1]).toBe(hs[1]);
    expect(withProviders(hs, null)).toBe(hs);
    expect(withProviders(hs, [])).toBe(hs);
  });

  it('builds the providers API from a data source and reads fetched models through it', async () => {
    const d = {
      listProviders: vi.fn(async () => []),
      putProvider: vi.fn(async () => ({ name: 'ollama', label: 'Ollama', url: 'http://localhost:11434' })),
      removeProvider: vi.fn(async () => undefined),
      getHarnesses: vi.fn(async () => [
        { name: 'opencode', label: 'OpenCode', found: true, access: [{ kind: 'ollama', label: 'Ollama', models: [], any_model: true }] },
      ]),
      getModels: vi.fn(async () => ({ harness: 'opencode', access: 'ollama', models: [{ id: 'llama3' }], source: 'api' as const })),
    };
    const { providersApiOf } = await import('../data/providers');
    const providers = providersApiOf(d as unknown as DataSource)!;
    expect(await providers.models!('ollama')).toEqual(['llama3']);
    expect(d.getModels).toHaveBeenCalledWith('opencode', 'ollama');
  });
});

describe('LiveDataSource and the providers', () => {
  const BASE = 'http://cockpit.test';

  it('reads the list, puts the fields in the body, and deletes by name', async () => {
    const seen: { method: string; url: string; headers: Record<string, string>; body?: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        seen.push({ method: init?.method ?? 'GET', url: input, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body as string | undefined });
        if (init?.method === 'PUT') return new Response(JSON.stringify({ name: 'ollama', label: 'Ollama', url: 'http://localhost:11434' }), { status: 200 });
        if (init?.method === 'DELETE') return new Response(null, { status: 204 });
        return new Response(JSON.stringify({ providers: [{ name: 'ollama', label: 'Ollama', url: 'http://localhost:11434' }, { label: 'no name' }] }), { status: 200 });
      }),
    );
    const src = new LiveDataSource({ baseUrl: BASE });
    const list = await src.listProviders();
    const ep = await src.putProvider('ollama', { label: 'Ollama', url: 'http://localhost:11434' });
    await src.removeProvider('ollama');
    expect(list).toEqual([{ name: 'ollama', label: 'Ollama', url: 'http://localhost:11434' }]);
    expect(ep).toEqual({ name: 'ollama', label: 'Ollama', url: 'http://localhost:11434' });
    expect(seen[0]).toMatchObject({ method: 'GET', url: `${BASE}/api/v0/providers` });
    expect(seen[1]).toMatchObject({
      method: 'PUT',
      url: `${BASE}/api/v0/providers/ollama`,
      body: JSON.stringify({ label: 'Ollama', url: 'http://localhost:11434' }),
    });
    expect(seen[1].headers['Content-Type']).toBe('application/json');
    expect(seen[1].headers['If-Match']).toBeUndefined();
    expect(seen[1].headers['If-None-Match']).toBeUndefined();
    expect(seen[2]).toMatchObject({ method: 'DELETE', url: `${BASE}/api/v0/providers/ollama` });
    expect(Object.keys(seen[2].headers)).not.toContain('If-Match');
    expect(seen.every((x) => !x.url.includes('http://localhost'))).toBe(true);
  });

  it('omits models and secret from the PUT body when they are empty', async () => {
    const seen: { method: string; url: string; body?: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        seen.push({ method: init?.method ?? 'GET', url: input, body: init?.body as string | undefined });
        if (init?.method === 'PUT') return new Response(JSON.stringify({ name: 'ollama', label: 'Ollama', url: 'http://localhost:11434' }), { status: 200 });
        return new Response(JSON.stringify({ providers: [] }), { status: 200 });
      }),
    );
    const src = new LiveDataSource({ baseUrl: BASE });
    await src.putProvider('ollama', { label: 'Ollama', url: 'http://localhost:11434', models: [], secret: '' });
    expect(seen[0].body).toBe(JSON.stringify({ label: 'Ollama', url: 'http://localhost:11434' }));
    await src.putProvider('ollama', { label: 'Ollama', url: 'http://localhost:11434', models: ['llama3'], secret: 'sk-abc' });
    expect(seen[1].body).toBe(JSON.stringify({ label: 'Ollama', url: 'http://localhost:11434', models: ['llama3'], secret: 'sk-abc' }));
  });

  it('reads a 404 list as none, and throws a refusal with its status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input === `${BASE}/api/v0/providers`) return new Response('', { status: 404 });
        if (init?.method === 'DELETE') return new Response(JSON.stringify({ error: 'no such provider: ollama' }), { status: 404 });
        return new Response(JSON.stringify({ error: 'provider url must have a host' }), { status: 400 });
      }),
    );
    const src = new LiveDataSource({ baseUrl: BASE });
    expect(await src.listProviders()).toBeNull();
    await expect(src.putProvider('ollama', { label: 'Ollama', url: 'localhost' })).rejects.toMatchObject({
      message: 'provider url must have a host',
      status: 400,
    });
    await expect(src.removeProvider('ollama')).rejects.toMatchObject({ message: 'no such provider: ollama', status: 404 });
  });
});
