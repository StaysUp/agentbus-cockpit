// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Combo } from '../components/Controls';
import { AgentsDialog } from '../components/AgentsDialog';
import { LiveDataSource } from '../data/LiveDataSource';
import { OPENROUTER_EMPTY, OPENROUTER_LOAD_ERROR } from '../data/openRouterModels';
import { Harness, ModelList, ModelOption } from '../types';
import { click, flush, render, unmountAll } from './helpers';

afterEach(unmountAll);

const menu = () => document.querySelector('[role="listbox"]');

async function focus(input: HTMLInputElement) {
  await act(async () => {
    input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    input.focus();
  });
}

describe('Combo with labels', () => {
  it('shows a label with the name beside it, finds it by either, and fills the name', async () => {
    const Box: React.FC = () => {
      const [v, setV] = useState('');
      return (
        <Combo name="m" label="Model" value={v} onChange={setV} suggestions={['gpt-6.1-sol', 'gemini-4-argon-medium']} labels={{ 'gemini-4-argon-medium': 'Gemini 4 Argon' }} />
      );
    };
    const r = await render(<Box />);
    const input = r.container.querySelector('input[name="m"]') as HTMLInputElement;
    await focus(input);
    const opt = menu()!.querySelector('[data-value="gemini-4-argon-medium"]')!;
    expect(opt.textContent).toContain('Gemini 4 Argon');
    expect(opt.textContent).toContain('gemini-4-argon-medium');
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(input, 'argon');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect([...menu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'))).toEqual(['gemini-4-argon-medium']);
    await click(menu()!.querySelector('[data-value="gemini-4-argon-medium"]'));
    expect(input.value).toBe('gemini-4-argon-medium');
  });
});

describe('The agent form and the list of models', () => {
  const harnesses: Harness[] = [
    { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [{ kind: 'subscription', label: 'Claude subscription', models: ['sonnet', 'opus', 'haiku'], any_model: true }] } as Harness,
    { name: 'codex', label: 'Codex', found: true, runners: [], access: [{ kind: 'subscription', label: 'ChatGPT sign-in', models: [], any_model: true }] } as Harness,
  ];

  it('keeps focus on Model and exposes the active suggestion as the list filters', async () => {
    const { container, unmount } = await render(
      <AgentsDialog loadHarnesses={async () => harnesses} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} />,
    );
    const input = container.querySelector<HTMLInputElement>('input[name="model"]')!;
    const press = (key: string) => act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
    const target = (attr: string) => document.getElementById(input.getAttribute(attr) ?? '');
    const active = () => target('aria-activedescendant')?.getAttribute('data-value');

    await focus(input);
    expect(target('aria-controls')?.getAttribute('role')).toBe('listbox');
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    await press('ArrowUp');
    expect(active()).toBe('haiku');
    await press('ArrowDown');
    expect(active()).toBe('sonnet');
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('');

    // Row zero still exists after filtering, but now it holds a different model.
    await typeIn(input, 'op');
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    await press('ArrowDown');
    expect(active()).toBe('opus');
    await press('Enter');
    expect(input.value).toBe('opus');
    expect(input.hasAttribute('aria-controls')).toBe(false);
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    unmount();
  });

  async function renderNewAgent(loadModels: (harness: string) => Promise<ModelList>) {
    const createAgent = vi.fn();
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => harnesses} createAgent={createAgent} updateAgent={vi.fn()} onClose={() => undefined} loadModels={loadModels} />,
    );
    return { container, createAgent, input: container.querySelector<HTMLInputElement>('input[name="model"]')! };
  }

  it('picks the first Codex model on switch and saves it even if Refresh changes the order', async () => {
    const lists: Record<string, ModelList> = {
      claude: { harness: 'claude', access: 'subscription', models: [{ id: 'sonnet' }, { id: 'opus' }, { id: 'haiku' }], source: 'fixed' },
      codex: { harness: 'codex', access: 'subscription', models: [{ id: 'gpt-6.1-sol' }, { id: 'gpt-6-luna' }], source: 'runner', fetched_at: '2026-11-13T10:00:00Z' },
    };
    const loadModels = vi.fn(async (h: string) => lists[h]);
    const { container, createAgent, input } = await renderNewAgent(loadModels);
    await flush();
    expect(loadModels).toHaveBeenCalledWith('claude', 'subscription', false);
    // The default is said once, in the placeholder; the line under the list says no count.
    expect(container.querySelector('.ad-models')?.textContent).not.toMatch(/models|default/);
    expect(container.querySelector('.ad-models-refresh')).toBeNull();
    await focus(input);
    await click(menu()!.querySelector('[data-value="sonnet"]'));
    expect(input.value).toBe('sonnet');
    await click(container.querySelector('[data-harness="codex"]'));
    await flush();
    expect(loadModels).toHaveBeenLastCalledWith('codex', 'subscription', false);
    expect(container.querySelector('.ad-models')?.textContent).not.toMatch(/models|default/);
    expect(input.value).toBe('gpt-6.1-sol');
    await click(input);
    expect([...menu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'))).toEqual(['gpt-6.1-sol', 'gpt-6-luna']);
    lists.codex = { ...lists.codex, models: [...lists.codex.models].reverse() };
    await click(container.querySelector('.ad-models-refresh'));
    await flush();
    expect(loadModels).toHaveBeenLastCalledWith('codex', 'subscription', true);
    expect(input.value).toBe('gpt-6.1-sol');
    await act(async () => {
      (container.querySelector('form.agent-form') as HTMLFormElement).requestSubmit();
    });
    await flush();
    expect(createAgent).toHaveBeenCalledWith({ name: 'Codex · gpt-6.1-sol', harness: 'codex', model: 'gpt-6.1-sol', access: 'subscription', mode: 'direct', home: 'person' });
  });

  it.each([
    { access: 'subscription', model: 'gpt-6.1-sol', expected: 'sonnet' },
    { access: 'api', model: 'gpt-6.1-sol', expected: 'first' },
    { access: 'api', model: 'shared', expected: 'shared' },
    { access: 'api', model: ' shared ', expected: 'shared' },
    { access: 'openrouter', model: 'custom/typed', expected: 'custom/typed' },
    { access: 'openrouter', model: ' ', expected: 'a/b' },
  ])('switches a saved agent from Codex to Claude Code on $access with $model', async ({ access, model, expected }) => {
    const choices = harnesses.map((h) => ({
      ...h,
      access: [
        ...h.access!,
        { kind: 'api', label: 'API key', models: ['first', 'shared'], any_model: true, key_name: h.name === 'codex' ? 'openai' : 'anthropic' },
        { kind: 'openrouter', label: 'OpenRouter key', models: ['a/b'], any_model: true },
      ],
    }));
    const edit = { id: 'a', name: 'Reviewer', harness: 'codex', access, model, mode: 'direct' as const };
    const updateAgent = vi.fn();
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => choices} edit={edit} createAgent={vi.fn()} updateAgent={updateAgent} onClose={() => undefined} />,
    );
    const input = container.querySelector<HTMLInputElement>('input[name="model"]')!;
    await click(container.querySelector('[data-harness="codex"]'));
    expect(input.value).toBe(model);
    await click(container.querySelector('[data-harness="claude"]'));
    expect(input.value).toBe(expected);
    await act(async () => container.querySelector<HTMLFormElement>('form.agent-form')!.requestSubmit());
    expect(updateAgent).toHaveBeenCalledWith(edit.id, { name: 'Reviewer', harness: 'claude', access, model: expected, mode: 'direct', description: '' });
  });

  it.each([
    { action: 'left alone', edits: [], expected: 'first' },
    { action: 'edited', edits: ['new-id'], expected: 'new-id' },
    { action: 'cleared', edits: ['new-id', ''], expected: '' },
  ])('handles a late model list with the field $action after a switch', async ({ edits, expected }) => {
    let finish!: (list: ModelList) => void;
    const codex = new Promise<ModelList>((resolve) => (finish = resolve));
    const loadModels = async (h: string): Promise<ModelList> =>
      h === 'codex' ? codex : { harness: h, access: 'subscription', models: [], source: 'fixed' };
    const { container, createAgent, input } = await renderNewAgent(loadModels);
    const save = container.querySelector<HTMLButtonElement>('.ad-save')!;
    await typeIn(input, 'shared');
    await click(container.querySelector('[data-harness="codex"]'));
    expect(input.value).toBe('');
    expect(input.placeholder).not.toContain('default');
    expect(save.disabled).toBe(true);
    await act(async () => container.querySelector('form')!.requestSubmit());
    expect(createAgent).not.toHaveBeenCalled();
    for (const value of edits) await typeIn(input, value);
    expect(save.disabled).toBe(edits.length === 0);
    await act(async () => finish({ harness: 'codex', access: 'subscription', models: [{ id: 'first' }, { id: 'shared' }], source: 'runner' }));
    expect(save.disabled).toBe(false);
    expect(container.querySelector('.ad-models')?.getAttribute('data-source')).toBe('runner');
    expect(input.value).toBe(expected);
    expect(container.querySelector<HTMLInputElement>('input[name="name"]')!.value).toBe(expected ? `Codex · ${expected}` : 'Codex');
  });

  it.each(['empty', 'error'])('leaves the default available after a switch with an %s model list', async (result) => {
    const loadModels = async (harness: string): Promise<ModelList> => {
      if (harness === 'codex' && result === 'error') throw new Error('offline');
      return { harness, access: 'subscription', models: [], source: 'runner' };
    };
    const { container, createAgent, input } = await renderNewAgent(loadModels);
    await click(container.querySelector('[data-harness="codex"]'));
    expect(input.value).toBe('');
    expect(input.placeholder).toBe("Codex's default");
    await click(container.querySelector('.ad-save'));
    expect(createAgent).toHaveBeenCalledWith({ name: 'Codex', harness: 'codex', access: 'subscription', mode: 'direct', home: 'person' });
  });

  it("says an empty model is the tool's default when the list has none, and takes a typed id", async () => {
    const loadModels = vi.fn(async (): Promise<ModelList> => ({ harness: 'codex', access: 'subscription', models: [], source: 'runner', error: "no runner has reported Codex's models yet" }));
    const createAgent = vi.fn(async () => ({}) as never);
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => [harnesses[1]]} createAgent={createAgent} updateAgent={vi.fn()} onClose={() => undefined} loadModels={loadModels} />,
    );
    await flush();
    expect(container.querySelector('.ad-models')?.textContent).toContain("No list of Codex's models yet.");
    expect((container.querySelector('input[name="model"]') as HTMLInputElement).placeholder).toBe("Codex's default");
    expect(container.textContent).not.toMatch(/default/i);
    expect(container.querySelector('.ad-models')?.textContent).not.toContain('Type a model id');
    const input = container.querySelector('input[name="model"]') as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(input, 'gpt-typed');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      (container.querySelector('form.agent-form') as HTMLFormElement).requestSubmit();
    });
    await flush();
    expect(createAgent).toHaveBeenCalledWith(expect.objectContaining({ harness: 'codex', model: 'gpt-typed' }));
  });
});

describe('LiveDataSource.getModels', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('asks for one harness and access, refresh only when asked, and keeps only ids and labels', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        urls.push(input);
        return new Response(
          JSON.stringify({ harness: 'claude', access: 'openrouter', models: [{ id: 'a/b', label: 'A: B' }, { id: 'c/d', label: 7 }, { label: 'no id' }], source: 'api', fetched_at: '2026-11-13T10:00:00Z' }),
          { status: 200 },
        );
      }),
    );
    const src = new LiveDataSource({ baseUrl: 'http://cockpit.test' });
    const l = await src.getModels('claude', 'openrouter');
    await src.getModels('claude', 'openrouter', true);
    expect(urls).toEqual(['http://cockpit.test/api/v0/harnesses/claude/models?access=openrouter', 'http://cockpit.test/api/v0/harnesses/claude/models?access=openrouter&refresh=true']);
    expect(l).toEqual({ harness: 'claude', access: 'openrouter', models: [{ id: 'a/b', label: 'A: B' }, { id: 'c/d' }], source: 'api', fetched_at: '2026-11-13T10:00:00Z' });
  });
});

describe('The agent form choices', () => {
  const harnesses: Harness[] = [
    { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [{ kind: 'subscription', label: 'Claude subscription', models: ['sonnet'], any_model: true }, { kind: 'openrouter', label: 'OpenRouter key', models: ['x/y'], any_model: true, key_env: 'OPENROUTER_API_KEY' }] } as Harness,
    { name: 'codex', label: 'Codex', found: true, runners: [], access: [{ kind: 'subscription', label: 'ChatGPT sign-in', models: [], any_model: true }] } as Harness,
  ];

  it('names each harness and access option by itself, and the heading and note click nothing', async () => {
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => harnesses} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} loadModels={async () => ({ harness: 'claude', access: 'subscription', models: [], source: 'fixed' }) as ModelList} />,
    );
    await flush();
    const on = (key: string) => [...container.querySelectorAll(`[data-${key}]`)].filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute(`data-${key}`));
    await click(container.querySelector('[data-harness="codex"]'));
    await flush();
    expect(on('harness')).toEqual(['codex']);
    const fields = [...container.querySelectorAll('.ad-set :is(label, .nd-field)')].filter((f) => f.querySelector('.nd-seg'));
    expect(fields.length).toBeGreaterThan(1);
    for (const f of fields) {
      await click(f.querySelector(':scope > span'));
      const note = f.querySelector('.nd-note');
      if (note) await click(note);
    }
    expect(on('harness')).toEqual(['codex']);
    // Access: with the second option chosen, its heading and note keep it.
    await click(container.querySelector('[data-harness="claude"]'));
    await flush();
    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    for (const f of fields) {
      await click(f.querySelector(':scope > span'));
      const note = f.querySelector('.nd-note');
      if (note) await click(note);
    }
    expect(on('access')).toEqual(['openrouter']);
    // A <label> around the options would name the first one by its whole text.
    for (const b of container.querySelectorAll('[data-harness], [data-access]')) expect((b as HTMLButtonElement).labels?.length ?? 0).toBe(0);
  });
});

const OR_CATALOGUE: ModelOption[] = [
  { id: 'openai/gpt-oss-120b', label: 'OpenAI: gpt-oss-120b' },
  { id: 'deepseek/deepseek-v4.1-flash', label: 'DeepSeek: DeepSeek V4.1 Flash' },
  { id: 'x-ai/grok-4.7', label: 'xAI: Grok 4.7' },
];

const OR_HARNESS = {
  name: 'claude',
  label: 'Claude Code',
  found: true,
  runners: [],
  access: [
    { kind: 'subscription', label: 'Claude subscription', models: ['sonnet', 'opus'], any_model: true },
    { kind: 'openrouter', label: 'OpenRouter key', models: ['deepseek/deepseek-v4.1-flash', 'missing/one'], any_model: true },
    { kind: 'api', label: 'API key', models: ['claude-sonnet'], any_model: false, key_name: 'anthropic' },
  ],
} as Harness;

// An earlier test can leave its menu on document.body. The one just opened is last.
const latestMenu = () => document.querySelectorAll('[role="listbox"]').item(document.querySelectorAll('[role="listbox"]').length - 1);

async function typeIn(input: HTMLInputElement, value: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('OpenRouter model picker', () => {
  it('loads the catalogue through AgentBus getModels, puts suggested models first, and submits a pick', async () => {
    const loadModels = vi.fn(async (h: string, a: string): Promise<ModelList> =>
      a === 'openrouter'
        ? { harness: h, access: a, models: OR_CATALOGUE, source: 'api', fetched_at: '2026-11-13T10:00:00Z' }
        : { harness: h, access: a, models: [{ id: 'sonnet' }, { id: 'opus' }], source: 'fixed' },
    );
    const createAgent = vi.fn(async () => ({}) as never);
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => [OR_HARNESS]} createAgent={createAgent} updateAgent={vi.fn()} onClose={() => undefined} loadModels={loadModels} />,
    );
    await flush();
    expect(loadModels).toHaveBeenCalledWith('claude', 'subscription', false);
    const sub = container.querySelector('input[name="model"]') as HTMLInputElement;
    await focus(sub);
    expect([...latestMenu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'))).toEqual(['sonnet', 'opus']);
    expect(latestMenu()!.querySelector('.menu-g')).toBeNull();
    await typeIn(sub, 'sonnet');

    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    expect(loadModels).toHaveBeenCalledWith('claude', 'openrouter', false);
    expect(container.querySelector('.ad-models')?.textContent).toContain('3 models');
    await click(container.querySelector('.ad-models-refresh'));
    await flush();
    expect(loadModels).toHaveBeenLastCalledWith('claude', 'openrouter', true);
    const model = container.querySelector('input[name="model"]') as HTMLInputElement;
    expect(model.value).toBe('deepseek/deepseek-v4.1-flash');
    await focus(model);
    expect([...latestMenu()!.querySelectorAll('.menu-g')].map((g) => g.textContent)).toEqual(['Suggested', 'All models']);
    expect([...latestMenu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'))).toEqual([
      'deepseek/deepseek-v4.1-flash',
      'missing/one',
      'openai/gpt-oss-120b',
      'x-ai/grok-4.7',
    ]);
    const flash = latestMenu()!.querySelector('[data-value="deepseek/deepseek-v4.1-flash"]')!;
    expect(flash.textContent).toContain('DeepSeek V4.1 Flash');
    expect(flash.textContent).toContain('deepseek/deepseek-v4.1-flash');
    expect(latestMenu()!.querySelector('[data-value="missing/one"]')!.querySelector('.sub')).toBeNull();

    await typeIn(model, 'xAI');
    expect([...latestMenu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'))).toEqual(['x-ai/grok-4.7']);
    expect([...latestMenu()!.querySelectorAll('.menu-g')].map((g) => g.textContent)).toEqual(['All models']);
    await click(latestMenu()!.querySelector('[data-value="x-ai/grok-4.7"]'));
    expect(model.value).toBe('x-ai/grok-4.7');
    expect((container.querySelector('input[name="name"]') as HTMLInputElement).value).toBe('Claude Code · x-ai/grok-4.7');
    await act(async () => {
      (container.querySelector('form.agent-form') as HTMLFormElement).requestSubmit();
    });
    await flush();
    expect(createAgent).toHaveBeenCalledWith({
      name: 'Claude Code · x-ai/grok-4.7',
      harness: 'claude',
      access: 'openrouter',
      model: 'x-ai/grok-4.7',
      mode: 'direct',
      home: 'person',
    });
  });

  it('submits a model id typed by hand, including when AgentBus catalogue load fails', async () => {
    const loadModels = vi.fn(async (_h: string, a: string): Promise<ModelList> => {
      if (a === 'openrouter') throw new Error(OPENROUTER_LOAD_ERROR);
      return { harness: 'claude', access: a, models: [{ id: 'sonnet' }], source: 'fixed' };
    });
    const createAgent = vi.fn(async () => ({}) as never);
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => [OR_HARNESS]} createAgent={createAgent} updateAgent={vi.fn()} onClose={() => undefined} loadModels={loadModels} />,
    );
    await flush();
    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    expect(container.querySelector('.ad-models')?.textContent).toContain(OPENROUTER_LOAD_ERROR);
    expect(loadModels).toHaveBeenCalledWith('claude', 'openrouter', false);
    const model = container.querySelector('input[name="model"]') as HTMLInputElement;
    expect(model.disabled).toBe(false);
    await focus(model);
    expect([...latestMenu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'))).toEqual([
      'deepseek/deepseek-v4.1-flash',
      'missing/one',
    ]);
    await typeIn(model, 'qwen/qwen3-coder:free');
    await act(async () => {
      (container.querySelector('form.agent-form') as HTMLFormElement).requestSubmit();
    });
    await flush();
    expect(createAgent).toHaveBeenCalledWith(expect.objectContaining({ access: 'openrouter', model: 'qwen/qwen3-coder:free', mode: 'direct', home: 'person' }));
  });

  it('says when the catalogue is empty, and leaves an API-key model as a fixed list', async () => {
    const loadModels = vi.fn(async (h: string, a: string): Promise<ModelList> =>
      a === 'openrouter'
        ? { harness: h, access: a, models: [], source: 'api' }
        : { harness: h, access: a, models: [{ id: 'sonnet' }], source: 'fixed' },
    );
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => [OR_HARNESS]} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} loadModels={loadModels} />,
    );
    await flush();
    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    expect(container.querySelector('.ad-models')?.textContent).toContain(OPENROUTER_EMPTY);
    const model = container.querySelector('input[name="model"]') as HTMLInputElement;
    await typeIn(model, 'custom/typed');
    expect(model.value).toBe('custom/typed');

    await click(container.querySelector('[data-access="api"]'));
    await flush();
    expect(container.querySelector('input[name="model"]')).toBeNull();
    expect(container.querySelector('[role="combobox"][name="model"]')).not.toBeNull();
    expect(loadModels.mock.calls.filter((c) => c[1] === 'openrouter')).toHaveLength(1);
  });

  it('keeps the loaded models when a refresh fails, and clears that note when a later one works', async () => {
    let failRefresh = false;
    const loadModels = vi.fn(async (h: string, a: string, refresh?: boolean): Promise<ModelList> => {
      if (a !== 'openrouter') return { harness: h, access: a, models: [{ id: 'sonnet' }], source: 'fixed' };
      if (refresh && failRefresh) throw new Error('the vendor\'s list of models could not be reached just now');
      return { harness: h, access: a, models: OR_CATALOGUE, source: 'api', fetched_at: '2026-11-13T10:00:00Z' };
    });
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => [OR_HARNESS]} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} loadModels={loadModels} />,
    );
    await flush();
    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    expect(container.querySelector('.ad-models')?.textContent).toContain('3 models');
    failRefresh = true;
    await click(container.querySelector('.ad-models-refresh'));
    await flush();
    const note = container.querySelector('.ad-models');
    expect(note?.textContent).toContain('could not be reached');
    expect(note?.textContent).not.toContain(OPENROUTER_LOAD_ERROR);
    const model = container.querySelector('input[name="model"]') as HTMLInputElement;
    expect(model.disabled).toBe(false);
    await focus(model);
    expect([...latestMenu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'))).toEqual([
      'deepseek/deepseek-v4.1-flash',
      'missing/one',
      'openai/gpt-oss-120b',
      'x-ai/grok-4.7',
    ]);
    failRefresh = false;
    await click(container.querySelector('.ad-models-refresh'));
    await flush();
    expect(container.querySelector('.ad-models')?.textContent).toContain('3 models');
    expect(container.querySelector('.ad-models')?.textContent).not.toContain('could not be reached');
  });

  it('searches ids and labels from the AgentBus catalogue', async () => {
    const loadModels = vi.fn(async (h: string, a: string): Promise<ModelList> =>
      a === 'openrouter'
        ? { harness: h, access: a, models: OR_CATALOGUE, source: 'api' }
        : { harness: h, access: a, models: [{ id: 'sonnet' }], source: 'fixed' },
    );
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => [OR_HARNESS]} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} loadModels={loadModels} />,
    );
    await flush();
    await click(container.querySelector('[data-access="openrouter"]'));
    await flush();
    const model = container.querySelector('input[name="model"]') as HTMLInputElement;
    await focus(model);
    await typeIn(model, 'x-ai');
    expect([...latestMenu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'))).toEqual(['x-ai/grok-4.7']);
    await typeIn(model, 'DeepSeek');
    expect([...latestMenu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'))).toEqual(['deepseek/deepseek-v4.1-flash']);
  });

  it('never requests openrouter.ai from the browser', async () => {
    const urls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ harness: 'claude', access: 'openrouter', models: OR_CATALOGUE, source: 'api' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const src = new LiveDataSource({ baseUrl: 'http://cockpit.test' });
      await src.getModels('claude', 'openrouter');
      expect(urls).toEqual(['http://cockpit.test/api/v0/harnesses/claude/models?access=openrouter']);
      expect(urls.some((u) => u.includes('openrouter.ai'))).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
