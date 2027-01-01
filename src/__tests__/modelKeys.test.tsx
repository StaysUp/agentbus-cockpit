// @vitest-environment jsdom
// The Models page: the model keys that are set, one made with "+ New",
// replaced and removed, and a typed value never shown again.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelsPage } from '../components/ModelsPage';
import { SecretsApi } from '../components/SecretField';
import { pageOf } from '../page';
import { setterWords } from '../components/SecretField';
import { SecretSetter, SecretStatus } from '../types';
import { formatWhen } from '../utils/format';
import { click, flush, render, unmountAll } from './helpers';

// Who set a secret, as the live API says it (the By type).
const PERSON: SecretSetter = { kind: 'person', key_id: 'key_0123456789abcdef', key_name: 'first key' };
const OTHER: SecretSetter = { kind: 'person', key_id: 'key_fedcba9876543210', key_name: 'laptop' };

// Fake values: no one's credential.
const FAKE = 'sk-ant-api03-fake0000111122223333';
const FAKE2 = 'sk-or-v1-fake0000111122223333444455556666';

// A fake control: keeps each secret with a version, refuses a stale one
// (412) as the API does, and never sends a value back.
function fakeControl(start: SecretStatus[] = []) {
  const kept = new Map(start.map((s) => [s.name, { ...s }]));
  let n = 10;
  const refuse = (status: number, words: string) => Object.assign(new Error(words), { status });
  const api: SecretsApi = {
    list: vi.fn(async () => [...kept.values()].map((s) => ({ ...s }))),
    put: vi.fn(async (name: string, _value: string, version?: string) => {
      const cur = kept.get(name);
      if (version === undefined && cur) throw refuse(412, 'secret already set');
      if (version !== undefined && cur?.version !== version) throw refuse(412, 'version changed');
      const st: SecretStatus = { name, set: true, set_at: '2026-12-21T09:00:00Z', set_by: PERSON, version: String(++n) };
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

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const row = (c: HTMLElement, name: string) => c.querySelector(`[data-secret="${name}"]`) as HTMLElement | null;
// Its data, by the headings of the list.
const data = (c: HTMLElement, name: string) => [...row(c, name)!.querySelectorAll('.row-d')].map((x) => x.textContent);
const field = (c: HTMLElement) => c.querySelector('input[type="password"]') as HTMLInputElement | null;
// "+ New", with the vendor picked.
async function openNew(c: HTMLElement, label: string) {
  await click(c.querySelector('.new-model'));
  await click(c.querySelector('[role="dialog"] [aria-haspopup="listbox"]'));
  await click([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes(label)));
}
async function submit(c: HTMLElement) {
  await act(async () => {
    c.querySelector('[role="dialog"]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
}

afterEach(() => {
  unmountAll();
  window.history.replaceState(null, '', '/');
});

async function page(api: SecretsApi) {
  window.history.replaceState(null, '', '/models');
  const r = await render(<ModelsPage api={api} nav={{}} />);
  await flush();
  return r.container;
}

describe('the Models page', () => {
  it('is its own address', () => {
    expect(pageOf('/models')).toBe('models');
    // No old address is kept.
    expect(pageOf('/secrets')).toBe('cockpit');
  });

  it('lists the keys that are set, with when and by whom, and says what is wrong with one that cannot be used', async () => {
    const { api } = fakeControl([
      { name: 'model/anthropic', set: true, set_at: '2026-12-20T08:00:00Z', set_by: PERSON, version: '1' },
      { name: 'model/openai', set: true, unusable: true, version: '2' },
    ]);
    const c = await page(api);
    expect([...c.querySelectorAll('[data-secret]')].map((x) => x.getAttribute('data-secret'))).toEqual(['model/anthropic', 'model/openai']);
    expect(data(c, 'model/anthropic')).toEqual([formatWhen('2026-12-20T08:00:00Z'), 'first key']);
    // Nothing is said of a key that works.
    expect(row(c, 'model/anthropic')!.querySelector('[data-state]')).toBeNull();
    const bad = row(c, 'model/openai')!.querySelector('[data-state]')!;
    expect(bad.getAttribute('aria-label')).toContain('cannot be used');
    expect(bad.getAttribute('title')).toBe(bad.getAttribute('aria-label'));
    // No value field until Edit is pressed.
    expect(field(c)).toBeNull();
  });

  it('+ New sets a key with If-None-Match (no version), and the value is never in the page after sending', async () => {
    const { api } = fakeControl([{ name: 'model/openai', set: true, version: '2' }]);
    const c = await page(api);
    await click(c.querySelector('.new-model'));
    await click(c.querySelector('[role="dialog"] [aria-haspopup="listbox"]'));
    // Only a vendor with no key.
    expect([...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)).not.toContain('OpenAI API key');
    await click([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes('Anthropic')));
    const input = field(c)!;
    expect(input.type).toBe('password');
    expect(input.autocomplete).toBe('off');
    await type(input, ` ${FAKE}\n`);
    await submit(c);
    expect(api.put).toHaveBeenCalledWith('model/anthropic', FAKE);
    expect(row(c, 'model/anthropic')).not.toBeNull();
    expect(field(c)).toBeNull();
    expect(c.innerHTML).not.toContain(FAKE);
  });

  it('replaces a set secret with If-Match on its version', async () => {
    const { api } = fakeControl([{ name: 'model/openrouter', set: true, version: '7' }]);
    const c = await page(api);
    await click(row(c, 'model/openrouter')!.querySelector('.act-edit'));
    await type(field(c)!, FAKE2);
    await act(async () => {
      field(c)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await flush();
    expect(api.put).toHaveBeenCalledWith('model/openrouter', FAKE2, '7');
    expect(field(c)).toBeNull();
    expect(c.innerHTML).not.toContain(FAKE2);
  });

  it('removes a secret with If-Match, after asking', async () => {
    const { api } = fakeControl([{ name: 'model/gemini', set: true, version: '5' }]);
    const c = await page(api);
    await click(row(c, 'model/gemini')!.querySelector('.act-remove'));
    expect(api.remove).not.toHaveBeenCalled();
    await click(document.querySelector('.confirm-go'));
    await flush();
    expect(api.remove).toHaveBeenCalledWith('model/gemini', '5');
    expect(row(c, 'model/gemini')).toBeNull();
  });

  it('on a 412 shows the API words, says it changed elsewhere, reads the list again, and clears the field', async () => {
    const f = fakeControl([{ name: 'model/anthropic', set: true, version: '1' }]);
    const c = await page(f.api);
    await click(row(c, 'model/anthropic')!.querySelector('.act-edit'));
    // Changed elsewhere meanwhile.
    f.kept.set('model/anthropic', { name: 'model/anthropic', set: true, set_by: OTHER, version: '2' });
    const reads = (f.api.list as ReturnType<typeof vi.fn>).mock.calls.length;
    await type(field(c)!, FAKE);
    await click(c.querySelector('.key-save'));
    await flush();
    expect(f.api.put).toHaveBeenCalledWith('model/anthropic', FAKE, '1');
    expect(row(c, 'model/anthropic')?.querySelector('.form-error')?.textContent).toContain('version changed');
    expect(c.querySelector('.secrets-stale')?.textContent).toBe('It changed elsewhere. The list was read again.');
    expect((f.api.list as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(reads);
    expect(data(c, 'model/anthropic')[1]).toBe('laptop');
    // The typed value is gone from the field and the page.
    expect(field(c)?.value).toBe('');
    expect(c.innerHTML).not.toContain(FAKE);
    // A second try uses the version just read.
    await type(field(c)!, FAKE);
    await click(c.querySelector('.key-save'));
    await flush();
    expect(f.api.put).toHaveBeenLastCalledWith('model/anthropic', FAKE, '2');
    expect(c.querySelector('.secrets-stale')).toBeNull();
    expect(c.innerHTML).not.toContain(FAKE);
  });

  it("shows a refused value in the API's words, with the field kept open and empty", async () => {
    const { api } = fakeControl();
    api.put = vi.fn(async () => {
      throw Object.assign(new Error('the value must be one line of 16 to 512 characters with no spaces'), { status: 400 });
    });
    const c = await page(api);
    await openNew(c, 'xAI');
    await type(field(c)!, 'a b');
    await submit(c);
    expect(c.querySelector('[role="dialog"] .form-error')?.textContent).toContain('no spaces');
    expect(row(c, 'model/xai')).toBeNull();
    expect(field(c)?.value).toBe('');
    expect(c.querySelector('.secrets-stale')).toBeNull();
  });

  it('says who set each secret in words, by the kinds the API allows, and never "[object Object]"', async () => {
    const at = '2026-12-19T08:00:00Z';
    const { api } = fakeControl([
      { name: 'model/anthropic', set: true, set_at: at, set_by: PERSON, version: '1' },
      // A key from before 0.6.15 carries no name.
      { name: 'model/openai', set: true, set_at: at, set_by: { kind: 'person' }, version: '1' },
      { name: 'model/gemini', set: true, set_at: at, set_by: { kind: 'agent', agent: 'a_0123456789abcdef', session: 's1', turn: 't1' }, version: '1' },
      { name: 'model/openrouter', set: true, set_at: at, set_by: { kind: 'agentbus' }, version: '1' },
      // A kind the cockpit does not know says only when.
      { name: 'model/xai', set: true, set_at: at, set_by: { kind: 'robot' }, version: '1' },
    ]);
    const c = await page(api);
    const when = formatWhen(at);
    const detail = (name: string) => data(c, name).join(', ');
    expect(detail('model/anthropic')).toBe(`${when}, first key`);
    expect(detail('model/openai')).toBe(`${when}, an API key`);
    expect(detail('model/gemini')).toBe(`${when}, an agent`);
    expect(detail('model/openrouter')).toBe(`${when}, AgentBus`);
    expect(detail('model/xai')).toBe(`${when}, —`);
    expect(c.textContent).not.toContain('[object Object]');
    expect(c.textContent).not.toContain('key_0123456789abcdef');
  });

  it.each(['returns old statuses', 'fails'] as const)('ignores an earlier list read that %s after a later write', async (outcome) => {
    const { api, kept } = fakeControl();
    const snapshot = () => [...kept.values()].map((s) => ({ ...s }));
    let finishEarlier!: () => void;
    const read = vi.fn(async () => snapshot());
    api.list = read;
    const c = await page(api);

    // The first successful write starts a list read that does not finish yet.
    read.mockImplementationOnce(() => {
      const old = snapshot();
      return new Promise<SecretStatus[]>((resolve, reject) => {
        finishEarlier = () => outcome === 'fails' ? reject(new Error('old list failed')) : resolve(old);
      });
    });
    await openNew(c, 'Anthropic');
    await type(field(c)!, FAKE);
    await submit(c);
    expect(read).toHaveBeenCalledTimes(2);

    // A second write succeeds and the newer read sees both secrets.
    await openNew(c, 'OpenRouter');
    await type(field(c)!, FAKE2);
    await submit(c);
    expect(read).toHaveBeenCalledTimes(3);
    expect(row(c, 'model/anthropic')).not.toBeNull();
    expect(row(c, 'model/openrouter')).not.toBeNull();

    // An earlier response must not undo either row or add a stale error.
    await act(async () => finishEarlier());
    expect(row(c, 'model/anthropic')).not.toBeNull();
    expect(row(c, 'model/openrouter')).not.toBeNull();
    expect(c.textContent).not.toContain('old list failed');
  });

  it('says so on a service that keeps no secrets', async () => {
    const c = await page({ list: async () => null, put: vi.fn(), remove: vi.fn() });
    expect(c.textContent).toContain('This service keeps no model keys.');
  });

  it('shows Save and Cancel directly on the edit row with no Reset, and Cancel clears and closes it', async () => {
    const { api } = fakeControl([{ name: 'model/anthropic', set: true, version: '1' }]);
    const c = await page(api);
    await click(row(c, 'model/anthropic')!.querySelector('.act-edit'));
    const box = row(c, 'model/anthropic')!.querySelector('.cs-input')!;
    const buttons = () => [...box.children].filter((el) => el.tagName === 'BUTTON').map((b) => b.textContent);
    expect(buttons()).toEqual(['Save', 'Cancel']);
    expect((box.querySelector('.key-save') as HTMLButtonElement).disabled).toBe(true);
    await type(field(c)!, FAKE);
    expect(buttons()).toEqual(['Save', 'Cancel']);
    expect(box.querySelector('.save-reset, .key-reset')).toBeNull();
    expect((box.querySelector('.key-save') as HTMLButtonElement).disabled).toBe(false);
    await click(box.querySelector('.key-cancel'));
    expect(field(c)).toBeNull();
    expect(c.innerHTML).not.toContain(FAKE);
  });
});

describe('who set a key', () => {
  it('names the key, and beside it the sign-in it was done through', () => {
    expect(setterWords(PERSON)).toBe('first key');
    expect(setterWords({ ...PERSON, signin: 'si_0123456789abcdef' })).toBe('first key, sign-in si_0123456789abcdef');
  });
});
