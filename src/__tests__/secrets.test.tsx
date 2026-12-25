// @vitest-environment jsdom
// The Secrets page: every model key and the GitHub token listed whether set
// or not, set and remove only, and a typed value never shown again.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecretsApi, SecretsPage } from '../components/SecretsPage';
import { pageOf } from '../page';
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

function holdNextRead(api: SecretsApi) {
  let finish!: (list: SecretStatus[]) => void;
  vi.mocked(api.list).mockReturnValueOnce(new Promise((resolve) => {
    finish = resolve;
  }));
  return finish;
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const row = (c: HTMLElement, name: string) => c.querySelector(`[data-secret="${name}"]`) as HTMLElement | null;
const state = (c: HTMLElement, name: string) => row(c, name)?.querySelector('.cs-status')?.textContent;
const field = (c: HTMLElement) => c.querySelector('.secret-row input[type="password"]') as HTMLInputElement | null;

afterEach(() => {
  unmountAll();
  window.history.replaceState(null, '', '/');
});

async function page(api: SecretsApi) {
  window.history.replaceState(null, '', '/secrets');
  const r = await render(<SecretsPage api={api} onBack={() => undefined} />);
  await flush();
  return r.container;
}

describe('the Secrets page', () => {
  it('is its own address', () => {
    expect(pageOf('/secrets')).toBe('secrets');
  });

  it('lists every model key, set or not, with when and by whom, and asks to set again one that cannot be used', async () => {
    const { api } = fakeControl([
      { name: 'model/anthropic', set: true, set_at: '2026-12-20T08:00:00Z', set_by: PERSON, version: '1' },
      { name: 'model/openai', set: true, unusable: true, version: '2' },
    ]);
    const c = await page(api);
    const names = [...c.querySelectorAll('.secret-row')].map((x) => x.getAttribute('data-secret'));
    expect(names).toEqual(['model/anthropic', 'model/openai', 'model/gemini', 'model/openrouter', 'model/xai']);
    expect(state(c, 'model/anthropic')).toBe('set');
    expect(row(c, 'model/anthropic')?.querySelector('.cs-until')?.textContent).toBe(`since ${formatWhen('2026-12-20T08:00:00Z')}, by first key`);
    expect(state(c, 'model/openai')).toBe('set it again');
    expect(row(c, 'model/openai')?.querySelector('.key-replace')?.textContent).toBe('Set again');
    expect(state(c, 'model/gemini')).toBe('not set');
    expect(row(c, 'model/gemini')?.querySelector('.key-set')?.textContent).toBe('Set');
    // No value field until Set is pressed.
    expect(field(c)).toBeNull();
  });

  it('sets a new secret with If-None-Match (no version), and the value is never in the page after sending', async () => {
    const { api } = fakeControl();
    const c = await page(api);
    await click(row(c, 'model/anthropic')!.querySelector('.key-set'));
    const input = field(c)!;
    expect(input.type).toBe('password');
    expect(input.autocomplete).toBe('off');
    await type(input, ` ${FAKE}\n`);
    await click(c.querySelector('.key-save'));
    await flush();
    expect(api.put).toHaveBeenCalledWith('model/anthropic', FAKE, undefined);
    expect(state(c, 'model/anthropic')).toBe('set');
    expect(field(c)).toBeNull();
    expect(c.innerHTML).not.toContain(FAKE);
  });

  it('replaces a set secret with If-Match on its version', async () => {
    const { api } = fakeControl([{ name: 'model/openrouter', set: true, version: '7' }]);
    const c = await page(api);
    await click(row(c, 'model/openrouter')!.querySelector('.key-replace'));
    await type(field(c)!, FAKE2);
    await act(async () => {
      field(c)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await flush();
    expect(api.put).toHaveBeenCalledWith('model/openrouter', FAKE2, '7');
    expect(state(c, 'model/openrouter')).toBe('set');
    expect(c.innerHTML).not.toContain(FAKE2);
  });

  it('removes a secret with If-Match, after asking', async () => {
    const { api } = fakeControl([{ name: 'model/gemini', set: true, version: '5' }]);
    const c = await page(api);
    await click(row(c, 'model/gemini')!.querySelector('.key-remove'));
    expect(api.remove).not.toHaveBeenCalled();
    await click(document.querySelector('.confirm-go'));
    await flush();
    expect(api.remove).toHaveBeenCalledWith('model/gemini', '5');
    expect(state(c, 'model/gemini')).toBe('not set');
  });

  it.each(['set', 'replace', 'remove'])('keeps the version seen at %s when another row refreshes the list', async (action) => {
    const name = 'model/anthropic';
    const version = action === 'set' ? undefined : '1';
    const { api, kept } = fakeControl(version ? [{ name, set: true, version }] : []);
    const c = await page(api);

    // Save a different row, but let its list read finish after the action opens.
    const other = row(c, 'model/openrouter')!;
    await click(other.querySelector('.key-set'));
    await type(field(c)!, FAKE2);
    const finish = holdNextRead(api);
    await click(other.querySelector('.key-save'));

    const target = row(c, name)!;
    await click(target.querySelector(`.key-${action}`));
    if (action === 'replace') await type(field(c)!, FAKE);
    kept.set(name, { name, set: true, version: '2', set_by: OTHER });
    await act(async () => finish([...kept.values()]));
    expect(target.querySelector('.cs-until')?.textContent).toBe('by laptop');

    if (action === 'remove') {
      await click(target.querySelector('.confirm-go'));
      expect(api.remove).toHaveBeenCalledWith(name, version);
    } else {
      if (action === 'replace') await click(target.querySelector('.key-reset'));
      await type(field(c)!, FAKE);
      await click(target.querySelector('.key-save'));
      expect(api.put).toHaveBeenLastCalledWith(name, FAKE, version);
    }
    expect(kept.get(name)?.version).toBe('2');
    expect(c.querySelector('.secrets-stale')).not.toBeNull();

    if (action === 'remove') {
      expect(target.querySelector('.confirm-go')).toBeNull();
      expect(target.querySelector('.form-error')?.textContent).toContain('version changed');
      await click(target.querySelector('.key-remove'));
      await click(target.querySelector('.confirm-go'));
      expect(api.remove).toHaveBeenLastCalledWith(name, '2');
      expect(kept.has(name)).toBe(false);
    }
  });

  it('on a 412 shows the API words, says it changed elsewhere, reads the list again, and clears the field', async () => {
    const f = fakeControl([{ name: 'model/anthropic', set: true, version: '1' }]);
    const c = await page(f.api);
    await click(row(c, 'model/anthropic')!.querySelector('.key-replace'));
    // Changed elsewhere meanwhile.
    f.kept.set('model/anthropic', { name: 'model/anthropic', set: true, set_by: OTHER, version: '2' });
    const finish = holdNextRead(f.api);
    await type(field(c)!, FAKE);
    await click(c.querySelector('.key-save'));
    expect(field(c)?.disabled).toBe(true);
    expect(field(c)?.value).toBe('');
    expect(c.textContent).not.toContain('The list was read again.');
    await act(async () => finish([...f.kept.values()]));
    expect(field(c)?.disabled).toBe(false);
    expect(f.api.put).toHaveBeenCalledWith('model/anthropic', FAKE, '1');
    expect(row(c, 'model/anthropic')?.querySelector('.form-error')?.textContent).toContain('version changed');
    expect(c.querySelector('.secrets-stale')?.textContent).toBe('It changed elsewhere. The list was read again.');
    expect(row(c, 'model/anthropic')?.querySelector('.cs-until')?.textContent).toBe('by laptop');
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

  it('lets a failed conflict refresh be read again without losing other edits', async () => {
    const name = 'model/anthropic';
    const { api, kept } = fakeControl([{ name, set: true, version: '1' }]);
    const c = await page(api);
    const other = row(c, 'model/openrouter')!;
    await click(other.querySelector('.key-set'));
    await type(field(c)!, FAKE2);
    await click(row(c, name)!.querySelector('.key-replace'));
    await type(field(c)!, FAKE);
    kept.set(name, { name, set: true, version: '2' });
    vi.mocked(api.list).mockRejectedValueOnce(new Error('Read failed'));
    await click(row(c, name)!.querySelector('.key-save'));
    expect(field(c)?.disabled).toBe(false);
    expect(c.textContent).toContain('Read failed');
    expect(c.textContent).not.toContain('The list was read again.');
    const finish = holdNextRead(api);
    await click([...c.querySelectorAll('button')].find((b) => b.textContent === 'Read again'));
    expect(field(c)?.disabled).toBe(true);
    expect(other.querySelector('input')?.disabled).toBe(false);
    await act(async () => finish([...kept.values()]));
    expect(field(c)?.disabled).toBe(false);
    expect(other.querySelector('input')?.value).toBe(FAKE2);
    await type(field(c)!, FAKE);
    await click(row(c, name)!.querySelector('.key-save'));
    expect(api.put).toHaveBeenLastCalledWith(name, FAKE, '2');
    expect(c.textContent).not.toContain('Read failed');
  });

  it("shows a refused value in the API's words, with the field kept open and empty", async () => {
    const { api } = fakeControl();
    api.put = vi.fn(async () => {
      throw Object.assign(new Error('the value must be one line of 16 to 512 characters with no spaces'), { status: 400 });
    });
    const c = await page(api);
    await click(row(c, 'model/xai')!.querySelector('.key-set'));
    await type(field(c)!, 'a b');
    await click(c.querySelector('.key-save'));
    await flush();
    expect(row(c, 'model/xai')?.querySelector('.form-error')?.textContent).toContain('no spaces');
    expect(state(c, 'model/xai')).toBe('not set');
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
    const when = `since ${formatWhen(at)}`;
    const detail = (name: string) => row(c, name)?.querySelector('.cs-until')?.textContent;
    expect(detail('model/anthropic')).toBe(`${when}, by first key`);
    expect(detail('model/openai')).toBe(`${when}, by an API key`);
    expect(detail('model/gemini')).toBe(`${when}, by an agent`);
    expect(detail('model/openrouter')).toBe(`${when}, by AgentBus`);
    expect(detail('model/xai')).toBe(when);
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
    await click(row(c, 'model/anthropic')!.querySelector('.key-set'));
    await type(field(c)!, FAKE);
    await click(c.querySelector('.key-save'));
    await flush();
    expect(read).toHaveBeenCalledTimes(2);

    // A second write succeeds and the newer read sees both secrets.
    await click(row(c, 'model/openrouter')!.querySelector('.key-set'));
    await type(field(c)!, FAKE2);
    await click(c.querySelector('.key-save'));
    await flush();
    expect(read).toHaveBeenCalledTimes(3);
    expect(state(c, 'model/anthropic')).toBe('set');
    expect(state(c, 'model/openrouter')).toBe('set');

    // An earlier response must not undo either row or add a stale error.
    await act(async () => finishEarlier());
    expect(state(c, 'model/anthropic')).toBe('set');
    expect(state(c, 'model/openrouter')).toBe('set');
    expect(c.textContent).not.toContain('old list failed');
  });

  it('says so on a service that keeps no secrets', async () => {
    const c = await page({ list: async () => null, put: vi.fn(), remove: vi.fn() });
    expect(c.textContent).toContain('This service keeps no secrets.');
  });
});
