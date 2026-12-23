// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { signInOf } from '../components/SignInDot';
import { LiveDataSource } from '../data/LiveDataSource';
import { Harness, SecretStatus } from '../types';
import { click, flush, render } from './helpers';

// Fake keys: no one's credential.
const FAKE_ANTH = 'sk-ant-api03-fake0000111122223333';

const NONE: SecretStatus[] = [];
const ANTH_SET: SecretStatus[] = [{ name: 'model/anthropic', set: true, version: '3' }];

// A link's click as a browser sends it: cancelable, so the cockpit's own
// move replaces the browser's.
async function follow(el: Element | null | undefined) {
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  });
}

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

  it('shows whether the Anthropic key is set, points to Secrets, starts with no model, and saves access api', async () => {
    const createAgent = vi.fn(async () => ({}) as never);
    const onOpenSecrets = vi.fn();
    const { container } = await render(
      <AgentsDialog
        loadHarnesses={async () => harnesses}
        createAgent={createAgent}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        secrets={NONE}
        onOpenSecrets={onOpenSecrets}
      />,
    );
    await flush();
    await click(container.querySelector('[data-access="api"]'));
    await flush();
    const card = container.querySelector('.key-row[data-harness="anthropic"]');
    expect(card?.querySelector('.cs-status')?.textContent).toBe('not set');
    // No field for the key here: it is set in Secrets.
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(card?.querySelector('.key-open')?.getAttribute('href')).toBe('/secrets');
    await follow(card?.querySelector('.key-open'));
    expect(onOpenSecrets).toHaveBeenCalledTimes(1);
    expect(createAgent).not.toHaveBeenCalled();
    // The access choice reads only "API key"; the row and note say whose.
    expect(container.querySelector('[data-access="api"]')?.textContent).toBe('API key');
    expect(container.textContent).toContain('AgentBus adds your Anthropic API key');
    expect((container.querySelector('input[name="model"]') as HTMLInputElement).value).toBe('');
    await act(async () => {
      (container.querySelector('form.agent-form') as HTMLFormElement).requestSubmit();
    });
    await flush();
    expect(createAgent).toHaveBeenCalledWith({ name: 'Claude Code', harness: 'claude', access: 'api', mode: 'direct', home: 'person' });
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
      ],
    } as Harness,
  ];

  it('shows the xAI key card, starts with its first model, and saves access xai', async () => {
    const createAgent = vi.fn(async () => ({}) as never);
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => harnesses} createAgent={createAgent} updateAgent={vi.fn()} onClose={() => undefined} secrets={[{ name: 'model/xai', set: true }]} />,
    );
    await flush();
    await click(container.querySelector('[data-access="xai"]'));
    await flush();
    expect(container.querySelector('.key-row[data-harness="xai"] .cs-status')?.textContent).toBe('set');
    expect(container.textContent).toContain('xAI API key');
    expect(container.textContent).toContain('AgentBus adds your xAI API key');
    expect((container.querySelector('input[name="model"]') as HTMLInputElement).value).toBe('grok-4.7');
    await act(async () => {
      (container.querySelector('form.agent-form') as HTMLFormElement).requestSubmit();
    });
    await flush();
    expect(createAgent).toHaveBeenCalledWith(expect.objectContaining({ harness: 'opencode', access: 'xai', model: 'grok-4.7' }));
  });
});
