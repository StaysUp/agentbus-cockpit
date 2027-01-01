// @vitest-environment jsdom
// AgentBus's own keys (/keys, 0.7.3): the tree of keys, agents' keys
// told apart, a key made by name with optional lines, lines changed with the
// version read (a 409 keeps what was typed), no way to remove one, a week's
// cost on a row, a refusal that names its line.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ApiKey, KeySignIn, keyTree, policyWords } from '../data/apiKeys';
import { checkConnection } from '../data/connection';
import { LiveDataSource } from '../data/LiveDataSource';
import { formatWhen } from '../utils/format';
import { click, factsOf, flushTurns, render, unmountAll, untilPopstate } from './helpers';

const BASE = 'http://cockpit.test';
// A fake value: no one's key.
const VALUE = `abp_${'0f'.repeat(32)}`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', created: '2026-12-22T08:00:00Z', policy: {}, version: 1, inherits: [] };
const CHILD: ApiKey = { id: 'key_00000000000000bb', name: 'ci', created: '2026-12-22T09:00:00Z', policy: { allow: [{ action: 'read' }], forbid: [{ action: 'permissions' }] }, version: 3, made_by: ROOT.id, inherits: [ROOT.id] };
const NONE: ApiKey = { id: 'key_00000000000000cc', name: 'nothing', created: '2026-12-22T09:00:00Z', policy: { allow: [] }, version: 1, made_by: ROOT.id, inherits: [ROOT.id] };
const AGENT: ApiKey = { id: 'key_00000000000000dd', name: 'Writer', created: '2026-12-22T10:00:00Z', policy: {}, version: 1, made_by: ROOT.id, inherits: [ROOT.id], agent: 'a_0123456789abcdef' };
// The browser the cockpit runs in, and another one, both signed in with the root
// key; and one signed in with a key below it, never used.
const MINE: KeySignIn = { id: 'si_00000000000000e1', key: ROOT.id, label: 'cockpit, Chrome, Dec 22', created: '2026-12-22T08:00:00Z', last_used: '2026-12-22T09:30:00Z' };
const LAPTOP: KeySignIn = { id: 'si_00000000000000e2', key: ROOT.id, label: 'cockpit, Firefox, Dec 21', created: '2026-12-21T08:00:00Z', last_used: '2026-12-21T08:30:00Z' };
const CI_BROWSER: KeySignIn = { id: 'si_00000000000000e3', key: CHILD.id, label: 'cockpit, Dec 20', created: '2026-12-20T08:00:00Z' };
const ALL = [ROOT, CHILD, NONE, AGENT];

// A fake service. on answers a call before the usual answer.
function service(keys: ApiKey[] = ALL, on: (method: string, path: string, body?: Record<string, unknown>) => Response | undefined = () => undefined) {
  const calls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
  const kept = keys.map((k) => ({ ...k }));
  const signins = [MINE, LAPTOP, CI_BROWSER];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, BASE);
      const method = init?.method ?? 'GET';
      const path = url.pathname;
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, path: path + url.search, body });
      const own = on(method, path, body);
      if (own) return own;
      if (path === '/api/v0/version') return json({ version: 'dev' });
      if (path === '/api/v0/sessions') return json({ store: 'st', seq: 1, sessions: [] });
      if (path === '/api/v0/secrets') return json({ secrets: [] });
      if (path === '/api/v0/keys/me') return json({ ...kept[0], signin: MINE });
      const login = /^\/api\/v0\/keys\/(key_\w+)\/signins(?:\/(si_\w+))?$/.exec(path);
      if (login && !login[2]) return json({ signins: signins.filter((x) => x.key === login[1]) });
      if (login && method === 'DELETE') {
        signins.splice(signins.findIndex((x) => x.id === login[2]), 1);
        return new Response(null, { status: 204 });
      }
      if (path === '/api/v0/costs')
        return json({
          by: url.searchParams.get('by'),
          costs:
            url.searchParams.get('by') === 'acting_key'
              ? [{ id: AGENT.id, cost_usd: 1.25, cost_complete: false, calls: 9, not_counted_calls: 2, not_counted: [{ model: 'x', why: 'no_price', calls: 2 }] }]
              : [{ id: CHILD.id, cost_usd: null, cost_complete: false, calls: 3, not_counted_calls: 3, not_counted: [{ model: 'y', why: 'partial', calls: 2 }, { why: 'no_usage', calls: 1 }] }],
          next_before: null,
        });
      if (path === '/api/v0/keys' && method === 'POST') {
        const made = { id: 'key_00000000000000ff', name: body.name, created: '2026-12-23T09:00:00Z', policy: body.policy ?? {}, version: 1, made_by: ROOT.id, inherits: [ROOT.id] };
        kept.push(made);
        return json({ ...made, key: VALUE }, 201);
      }
      if (path === '/api/v0/keys') return json({ keys: kept });
      const one = /^\/api\/v0\/keys\/(key_\w+)$/.exec(path);
      if (one && method === 'PATCH') {
        const k = kept.find((x) => x.id === one[1])!;
        if (body.version !== k.version) return json({ error: "the key's policy changed since that version: read it again", version: k.version }, 409);
        Object.assign(k, { policy: body.policy, version: k.version! + 1 });
        return json({ ...k, warnings: body.policy.allow?.some((r: { on?: string }) => r.on === 'Agent::Ghost') ? ['Agent::Ghost names no agent yet'] : undefined });
      }
      return json({ error: 'not found' }, 404);
    }),
  );
  return { calls, kept, signins };
}

async function open(path = '/keys') {
  window.history.replaceState(null, '', path);
  const r = await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 't' })} />);
  await flushTurns();
  return r.container;
}

async function type(el: Element | null, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit(c: HTMLElement) {
  await act(async () => {
    c.querySelector('form.key-new')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flushTurns();
}

const make = (c: HTMLElement) => c.querySelector('.key-make') as HTMLButtonElement;
const row = (c: HTMLElement, id: string) => c.querySelector(`[data-key="${id}"]`)!;
const posts = ({ calls }: ReturnType<typeof service>) => calls.filter((x) => x.method === 'POST' && x.path === '/api/v0/keys');

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('making a key', () => {
  it('makes one by name alone, and shows what it inherits first', async () => {
    const s = service();
    const c = await open();
    await click(c.querySelector('.new-key'));
    await flushTurns();
    expect(c.querySelector('.key-new .key-inherits')?.textContent).toContain(`What first key, ${ROOT.id}, may do. Keeps everything the keys above it allow.`);
    expect(c.querySelector('.key-new select, .key-new [name="policy"]')).toBeNull();
    expect(make(c).disabled).toBe(true);
    await type(c.querySelector('[name="key-name"]'), 'ci');
    await submit(c);
    expect(posts(s).map((x) => x.body)).toEqual([{ name: 'ci' }]);
  });

  it('sends the lines a person adds, as written, and refuses anything but allow and forbid', async () => {
    const s = service();
    const c = await open();
    await click(c.querySelector('.new-key'));
    await flushTurns();
    await type(c.querySelector('[name="key-name"]'), 'reader');
    await click(c.querySelector('.key-add-lines'));
    await type(c.querySelector('.key-new [name="lines"]'), '{"budget": 5}');
    expect(c.querySelector('.key-new label .nd-note')?.textContent).toContain('not budget');
    expect(make(c).disabled).toBe(true);
    const policy = { allow: [{ action: 'read', on: 'Session::s1' }] };
    await type(c.querySelector('.key-new [name="lines"]'), JSON.stringify(policy));
    expect(c.querySelector('.key-new label .nd-note')?.textContent).toContain('Allows only: read on session s1.');
    await submit(c);
    expect(posts(s)[0].body).toEqual({ name: 'reader', policy });
  });

  it('shows the value once: gone after Done, and never stored or logged', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    service();
    const c = await open();
    await click(c.querySelector('.new-key'));
    await flushTurns();
    await type(c.querySelector('[name="key-name"]'), 'reader');
    await submit(c);
    expect(c.querySelector('.key-value')?.textContent).toBe(VALUE);
    // Esc and a click outside do not close it: the key would be lost.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      c.querySelector('.modal-back')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(c.querySelector('.key-value')).not.toBeNull();
    await click(c.querySelector('.key-done'));
    await flushTurns();
    expect(document.documentElement.outerHTML).not.toContain(VALUE);
    expect(row(c, 'key_00000000000000ff').textContent).toContain('reader');
    expect(JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }) + window.location.href).not.toContain(VALUE);
    expect(JSON.stringify(logs.flatMap((l) => l.mock.calls.map((a) => a.map(String))))).not.toContain(VALUE);
  });

  it('keeps a key not copied yet through Back, a change of the address and a reload, until Done', async () => {
    let answer: (() => void) | undefined;
    service();
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (u: string, i?: RequestInit) => {
      if (i?.method === 'POST') await new Promise<void>((r) => (answer = r));
      return real(u, i);
    });
    const unload = () => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    window.history.replaceState(null, '', '/');
    window.history.pushState(null, '', '/keys');
    const c = await open();
    await click(c.querySelector('.new-key'));
    await flushTurns();
    await type(c.querySelector('[name="key-name"]'), 'ci');
    expect(unload()).toBe(false);
    await submit(c);
    // Back while it is being made, before there is a key to show.
    await untilPopstate(() => window.history.back(), 'Back while it is made');
    expect(unload()).toBe(true);
    await act(async () => answer!());
    await flushTurns();
    expect(c.querySelector('.key-value')?.textContent).toBe(VALUE);
    expect(c.querySelector('.key-held')?.textContent).toContain('Copy it, then press Done.');
    // Back again, with the key on screen.
    await untilPopstate(() => window.history.back(), 'Back with the key shown');
    expect(c.querySelector('.key-value')?.textContent).toBe(VALUE);
    expect(window.location.pathname).toBe('/keys');
    // Another page, by its link.
    await click(c.querySelector('.pg-list .colbody a[href="/models"]'));
    expect(window.location.pathname).toBe('/keys');
    expect(c.querySelector('.key-value')?.textContent).toBe(VALUE);
    expect(unload()).toBe(true);
    // After Done, the page can be left.
    await click(c.querySelector('.key-done'));
    expect(unload()).toBe(false);
    await untilPopstate(() => window.history.back(), 'Back after Done');
    expect(window.location.pathname).toBe('/');
    expect(document.documentElement.outerHTML).not.toContain(VALUE);
  });

  it('a make that is refused holds nothing', async () => {
    service(ALL, (m) => (m === 'POST' ? json({ error: 'too many keys' }, 409) : undefined));
    window.history.replaceState(null, '', '/');
    window.history.pushState(null, '', '/keys');
    const c = await open();
    await click(c.querySelector('.new-key'));
    await flushTurns();
    await type(c.querySelector('[name="key-name"]'), 'ci');
    await submit(c);
    await untilPopstate(() => window.history.back(), 'Back after a refusal');
    expect(window.location.pathname).toBe('/');
  });

  it('says why Back did nothing when the make was then refused, and not again on the next key', async () => {
    let answer: (() => void) | undefined;
    let refuse = true;
    service(ALL, (m) => (m === 'POST' && refuse ? json({ error: 'too many keys' }, 409) : undefined));
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (u: string, i?: RequestInit) => {
      if (i?.method === 'POST' && refuse) await new Promise<void>((r) => (answer = r));
      return real(u, i);
    });
    window.history.replaceState(null, '', '/');
    window.history.pushState(null, '', '/keys');
    const c = await open();
    await click(c.querySelector('.new-key'));
    await flushTurns();
    await type(c.querySelector('[name="key-name"]'), 'ci');
    await submit(c);
    await untilPopstate(() => window.history.back(), 'Back while it is made');
    expect(c.querySelector('.key-held')?.textContent).toContain('until AgentBus answers');
    await act(async () => answer!());
    await flushTurns();
    expect(c.querySelector('.key-refused')?.textContent).toBe('too many keys');
    expect(c.querySelector('.key-held')?.textContent).toContain('you can leave now');
    refuse = false;
    await submit(c);
    expect(c.querySelector('.key-value')).not.toBeNull();
    expect(c.querySelector('.key-held')).toBeNull();
  });

  it('lets the person leave a make that is never answered, saying a key may have been made', async () => {
    const { calls } = service();
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', (u: string, i?: RequestInit) => (i?.method === 'POST' ? new Promise(() => undefined) : real(u, i)));
    const c = await open();
    await click(c.querySelector('.new-key'));
    await flushTurns();
    await type(c.querySelector('[name="key-name"]'), 'ci');
    const cancel = () => c.querySelector('.key-new .dlg-cancel') as HTMLButtonElement;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await act(async () => {
        c.querySelector('form.key-new')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      await act(async () => vi.advanceTimersByTime(14_000));
      expect(cancel().disabled).toBe(true);
      await act(async () => vi.advanceTimersByTime(1_000));
    } finally {
      vi.useRealTimers();
    }
    expect(c.querySelector('.key-slow')?.textContent).toBe('AgentBus has not answered. A key may have been made. You can leave: the list shows it if so. Its value cannot be shown again, so make another. The first stays in the list, unused.');
    expect(make(c).disabled).toBe(true);
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
    const reads = () => calls.filter((x) => x.method === 'GET' && x.path === '/api/v0/keys').length;
    const before = reads();
    await click(cancel());
    await flushTurns();
    expect(c.querySelector('.key-new')).toBeNull();
    expect(reads()).toBe(before + 1);
  });

  it('never quotes a reply it cannot read', async () => {
    service(ALL, (m, p) => (m === 'POST' && p === '/api/v0/keys' ? new Response(`${VALUE} is not JSON`, { status: 201 }) : undefined));
    const src = new LiveDataSource({ baseUrl: BASE, token: 't' });
    const err = await src.createApiKey({ name: 'x' }).catch((e: Error) => e);
    expect(String(err)).toContain('Look for it in the list');
    expect(String(err)).not.toContain('abp_');
  });
});

// A row's values, by the headings of the list: what it may, what it may not,
// its cost and calls of the week, and when it was last used.
const values = (c: HTMLElement, id: string) => [...row(c, id).querySelectorAll('.row-d')].map((x) => x.textContent);
const lines = (c: HTMLElement, id: string) => values(c, id).slice(0, 2);

describe('the list', () => {
  it('is the tree it is, with agents and the root told apart', async () => {
    service();
    const c = await open();
    const kinds = [...c.querySelectorAll('[data-key]')].map((r) => [r.getAttribute('data-key'), r.querySelector('.row-ic [role="img"]')?.getAttribute('aria-label')]);
    expect(kinds).toEqual([
      [ROOT.id, 'The root key'],
      [CHILD.id, 'An API key'],
      [NONE.id, 'An API key'],
      [AGENT.id, "An agent's key"],
    ]);
    // Every key below the root is set in under it.
    const setIn = (id: string) => (row(c, id) as HTMLElement).style.getPropertyValue('--in');
    expect(setIn(ROOT.id)).toBe('');
    expect(setIn(CHILD.id)).toBe('1.25rem');
    expect(keyTree(ALL).map((n) => [n.k.id, n.below.map((b) => b.k.id)])).toEqual([[ROOT.id, [CHILD.id, NONE.id, AGENT.id]]]);
    // A click shows the rest: its id, and the keys above it.
    await click(row(c, CHILD.id));
    expect(c.querySelector('.info-panel code')?.textContent).toBe(CHILD.id);
    expect(c.querySelector('.info-panel')?.textContent).toContain(`first key, ${ROOT.id}`);
    await click(row(c, AGENT.id));
    expect(c.querySelector('.info-panel')?.textContent).toContain('It has no value');
  });

  it('says no allow and an empty allow apart', async () => {
    service();
    const c = await open();
    expect(lines(c, AGENT.id)).toEqual(['all its maker may', '—']);
    expect(lines(c, NONE.id)).toEqual(['nothing', '—']);
    expect(lines(c, CHILD.id)).toEqual(['read', 'change permissions']);
    expect(policyWords(undefined)).toEqual(['Its policy cannot be read, so it allows nothing.']);
    expect(policyWords({ allow: [{ action: 'read' }, { what: 'odd' } as never] })).toEqual(['Allows only: read and {"what":"odd"}.']);
  });

  it('shows a picked key its policy as it is stored, as JSON to copy, and says plainly when there is none to show', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: write } }));
    // Kept as stored: its order, an empty except and a field the cockpit does not know.
    const stored = { forbid: [{ on: 'Session::s1', action: 'read', except: [] }, { action: 'later', what: 'new' }], allow: [{ action: 'read' }] } as ApiKey['policy'];
    const UNREAD: ApiKey = { ...NONE, id: 'key_00000000000000ce', name: 'unread', policy: undefined };
    service([ROOT, { ...CHILD, policy: stored }, NONE, AGENT, UNREAD]);
    const c = await open();
    const policy = async (id: string) => {
      await click(row(c, id));
      const facts = factsOf(c.querySelector('.info-panel')!);
      expect([...facts.keys()]).not.toContain('Its lines');
      return facts.get('Policy')!;
    };
    const shown = await policy(CHILD.id);
    const text = shown.querySelector('pre')!.textContent!;
    expect(text).toBe(JSON.stringify(stored, null, 2));
    await click(shown.querySelector('button.copy'));
    expect(write.mock.calls).toEqual([[text]]);
    // The same text the editor opens with.
    await click(row(c, CHILD.id).querySelector('.act-edit'));
    expect(row(c, CHILD.id).querySelector<HTMLTextAreaElement>('[name="lines"]')!.value).toBe(text);
    // An empty allow is a policy, and allows nothing.
    expect(JSON.parse((await policy(NONE.id)).querySelector('pre')!.textContent!)).toEqual({ allow: [] });
    for (const [id, words] of [
      [ROOT.id, 'Empty: it may do everything.'],
      [AGENT.id, 'Empty: it may do all that the key above it may.'],
      [UNREAD.id, 'Its policy cannot be read, so it allows nothing.'],
    ]) {
      const said = await policy(id);
      expect(said.textContent).toBe(words);
      expect(said.querySelector('pre, button')).toBeNull();
    }
  });

  it("shows a week's cost on a row, and says what is not counted, never as $0", async () => {
    const s = service();
    const c = await open();
    const cost = (id: string) => values(c, id).slice(2, 4);
    const missed = (id: string) => row(c, id).querySelectorAll('.row-d')[2].querySelector('[title]')?.getAttribute('title');
    expect(cost(AGENT.id)).toEqual(['≥$1.25', '9']);
    expect(missed(AGENT.id)).toBe('2 of 9 not counted in full: 2 x (no known price)');
    expect(cost(CHILD.id)).toEqual(['not known', '3']);
    expect(missed(CHILD.id)).toBe('3 of 3 not counted in full: 2 y (priced in part), 1 (no usage in the reply)');
    expect(cost(NONE.id)).toEqual(['—', '—']);
    expect(c.querySelector('.pg-main')?.textContent).not.toContain('$0');
    const asked = s.calls.filter((x) => x.path.startsWith('/api/v0/costs')).map((x) => new URL(x.path, BASE).searchParams.get('by'));
    expect(asked.sort()).toEqual(['acting_key', 'starting_key']);
  });
});

describe("a key's sign-ins", () => {
  const under = (c: HTMLElement, id: string) =>
    [...row(c, id).querySelectorAll('[data-signin]')].map((r) => [r.getAttribute('data-signin'), r.querySelector('.row-name')?.textContent, r.querySelector('.row-line')?.textContent]);
  const signOut = (c: HTMLElement, s: KeySignIn) => click(c.querySelector(`[data-signin="${s.id}"] .act-signout`));
  const ask = (c: HTMLElement) => c.querySelector('.key-signout-ask');

  it('are under their key, with the browser, its last use and which is this one; a key with none says nothing', async () => {
    service();
    const c = await open();
    const at = (s: KeySignIn) => formatWhen(s.last_used);
    expect(under(c, ROOT.id)).toEqual([
      [MINE.id, MINE.label, `This browser · last used ${at(MINE)} · ${MINE.id}`],
      [LAPTOP.id, LAPTOP.label, `last used ${at(LAPTOP)} · ${LAPTOP.id}`],
    ]);
    expect(under(c, CHILD.id)).toEqual([[CI_BROWSER.id, CI_BROWSER.label, `never used · ${CI_BROWSER.id}`]]);
    expect(row(c, NONE.id).querySelector('.row-more')).toBeNull();
    // The key this browser acts with is marked, and only that one.
    expect([...c.querySelectorAll('[data-key]')].filter((r) => r.querySelector(':scope > .row-main .row-line')?.textContent === 'This cockpit').map((r) => r.getAttribute('data-key'))).toEqual([ROOT.id]);
  });

  it('signs another browser out after a confirm, and reads them again', async () => {
    const s = service();
    const c = await open();
    await signOut(c, LAPTOP);
    expect(ask(c)?.textContent).toContain('That browser is signed out now. Its key, and all made with it, stay.');
    expect(s.calls.some((x) => x.method === 'DELETE')).toBe(false);
    await click(ask(c)!.querySelector('.confirm-go'));
    await flushTurns();
    expect(s.calls.filter((x) => x.method === 'DELETE').map((x) => x.path)).toEqual([`/api/v0/keys/${ROOT.id}/signins/${LAPTOP.id}`]);
    expect(ask(c)).toBeNull();
    expect(under(c, ROOT.id).map((x) => x[0])).toEqual([MINE.id]);
  });

  it('asks only of the keys its own may end: the service refuses any other', async () => {
    const s = service([CHILD, ROOT, NONE]);
    await open();
    expect(s.calls.filter((x) => x.path.endsWith('/signins')).map((x) => x.path)).toEqual([`/api/v0/keys/${CHILD.id}/signins`]);
  });

  it('says when they could not be read, and nothing of a key that has just ended', async () => {
    const words = 'the store could not be read';
    service(ALL, (_m, p) => (p === `/api/v0/keys/${ROOT.id}/signins` ? json({ error: words }, 503) : p === `/api/v0/keys/${CHILD.id}/signins` ? json({ error: 'no such key' }, 404) : undefined));
    const c = await open();
    expect(row(c, ROOT.id).querySelector('.form-error')?.textContent).toBe(`Could not read its sign-ins: ${words} Read again`);
    expect(row(c, CHILD.id).querySelector('.row-more')).toBeNull();
  });
});

describe('reading costs', () => {
  const costs = (pages: (q: URLSearchParams) => Response) => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      const q = new URL(u).searchParams;
      asked.push(['before', 'store', 'after'].map((k) => q.get(k) ?? '-').join(' '));
      return pages(q);
    });
    return { asked, read: () => new LiveDataSource({ baseUrl: BASE, token: 't' }).listCosts('acting_key', '2026-12-17T00:00:00Z') };
  };
  const page = (store: string, id: string, next: number | null) => json({ store, seq: 7, costs: [{ id }], next_before: next });

  it('later pages are summed at the first page, by its store and seq', async () => {
    const c = costs((q) => (q.get('before') ? page('st', 'b', null) : page('st', 'a', 1)));
    expect((await c.read()).map((r) => r.id)).toEqual(['a', 'b']);
    expect(c.asked).toEqual(['- - -', '1 st 7']);
  });

  it('a store that changed is read once more from the start, with no row twice; then the error stands', async () => {
    let changed = true;
    const c = costs((q) => {
      if (!q.get('before')) return page(changed ? 'old' : 'new', 'a', 1);
      if (q.get('store') === 'old') {
        changed = false;
        return json({ error: 'the store changed', store: 'new' }, 409);
      }
      return page('new', 'b', null);
    });
    expect((await c.read()).map((r) => r.id)).toEqual(['a', 'b']);
    const never = costs((q) => (q.get('before') ? json({ error: 'the store changed' }, 409) : page('x', 'a', 1)));
    await expect(never.read()).rejects.toThrow('the store changed');
    expect(never.asked).toHaveLength(4);
  });
});

describe('changing lines', () => {
  async function edit(c: HTMLElement, id: string, text: string) {
    await click(row(c, id).querySelector('.act-edit'));
    await type(row(c, id).querySelector('[name="lines"]'), text);
  }
  const save = (c: HTMLElement, id: string) => click(row(c, id).querySelector('.key-save'));

  it('sends the lines with the version read, and shows the new ones and any warning', async () => {
    const s = service();
    const c = await open();
    await edit(c, CHILD.id, '{"allow": [{"action": "read", "on": "Agent::Ghost"}]}');
    await save(c, CHILD.id);
    await flushTurns();
    const patch = s.calls.find((x) => x.method === 'PATCH')!;
    expect(patch.path).toBe(`/api/v0/keys/${CHILD.id}`);
    expect(patch.body).toEqual({ version: 3, policy: { allow: [{ action: 'read', on: 'Agent::Ghost' }] } });
    expect(row(c, CHILD.id).querySelector('.key-warnings')?.textContent).toBe('Agent::Ghost names no agent yet');
    expect(lines(c, CHILD.id)).toEqual(['read on agent Ghost', '—']);
  });

  it('a 409 shows the API words and the lines in force, keeps what was typed, and Save then sends their version', async () => {
    const s = service();
    const c = await open();
    // Someone else changes it after it was read.
    const k = s.kept.find((x) => x.id === CHILD.id)!;
    Object.assign(k, { version: 4, policy: { allow: [] } });
    const typed = '{"forbid": [{"action": "send"}]}';
    await edit(c, CHILD.id, typed);
    await save(c, CHILD.id);
    await flushTurns();
    expect(row(c, CHILD.id).querySelector('.key-refused')?.textContent).toBe("the key's policy changed since that version: read it again");
    expect(row(c, CHILD.id).querySelector('.key-stale')?.textContent).toContain('Its policy now, version 4: Allows nothing.');
    expect((row(c, CHILD.id).querySelector('[name="lines"]') as HTMLTextAreaElement).value).toBe(typed);
    await save(c, CHILD.id);
    await flushTurns();
    expect(s.calls.filter((x) => x.method === 'PATCH').map((x) => x.body!.version)).toEqual([3, 4]);
    expect(row(c, CHILD.id).querySelector('.key-stale')).toBeNull();
  });
});

describe('the key the address names (#248)', () => {
  const panel = (c: HTMLElement) => c.querySelector('.info-panel');
  const warn = (c: HTMLElement) => c.querySelector('.form-warn');
  // Back or Forward to path.
  const go = async (path: string) => {
    await act(async () => {
      window.history.replaceState(null, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await flushTurns();
  };

  it('follows the key picked, and is cleared when its panel closes', async () => {
    service();
    const c = await open();
    await click(row(c, CHILD.id));
    expect(window.location.hash).toBe(`#${CHILD.id}`);
    expect(panel(c)).not.toBeNull();
    await click(panel(c)!.querySelector('.info-close'));
    expect(window.location.hash).toBe('');
    expect(panel(c)).toBeNull();
  });

  it('a key not in the list warns until another is picked', async () => {
    service();
    const c = await open('/keys#key_00000000000000ff');
    expect(warn(c)?.textContent).toContain('key_00000000000000ff is not in the list');
    await click(row(c, CHILD.id));
    expect(window.location.hash).toBe(`#${CHILD.id}`);
    expect(warn(c)).toBeNull();
  });

  it('Back and Forward open and close the key the address names', async () => {
    service();
    const c = await open();
    await go(`/keys#${CHILD.id}`);
    expect(panel(c)).not.toBeNull();
    await go('/keys');
    expect(panel(c)).toBeNull();
    await go('/keys#key_00000000000000ff');
    expect(warn(c)).not.toBeNull();
    await go('/keys');
    expect(warn(c)).toBeNull();
  });
});

describe('removing a key', () => {
  it('is not offered on any key, by mouse or keyboard', async () => {
    const s = service();
    const c = await open();
    const rows = [...c.querySelectorAll<HTMLElement>('[data-key]')];
    expect(rows).toHaveLength(ALL.length);
    const press = (el: Element, key: string) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
    for (const id of ALL.map((k) => k.id)) {
      await click(row(c, id));
      const controls = [...row(c, id).querySelectorAll('button, a, [tabindex]'), ...c.querySelectorAll('.info-panel button, .info-panel a')];
      expect(controls.map((x) => `${x.textContent} ${x.getAttribute('aria-label')} ${x.getAttribute('title')}`).join('\n')).not.toMatch(/remove|revoke|delete/i);
      for (const at of [row(c, id), ...row(c, id).querySelectorAll('button, [tabindex]')]) for (const key of ['Delete', 'Backspace']) await press(at, key);
      expect(c.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull();
    }
    expect(c.querySelector('.act-remove')).toBeNull();
    expect(s.calls.some((x) => x.method === 'DELETE' || x.path.endsWith('/made'))).toBe(false);
    // What stays: a change of each key, and signing a browser out.
    expect(c.querySelectorAll('[data-key] .act-edit')).toHaveLength(ALL.length);
    expect(c.querySelectorAll('.act-signout')).toHaveLength(s.signins.length);
  });

  it("an agent's key says it ends with its agent, and opens that agent, where it is removed", async () => {
    const agent = { id: AGENT.agent, name: 'Writer', harness: 'claude', access: 'subscription', mode: 'copy', key_id: AGENT.id, ready: true };
    const TOOL: ApiKey = { ...AGENT, id: 'key_00000000000000ce', name: 'agent claude', agent: 'claude' };
    service([...ALL, TOOL], (method, path) => (method === 'GET' && path === '/api/v0/agents' ? json({ agents: [agent] }) : undefined));
    const c = await open();
    // A tool's own key has no agent on the Agents page to point to.
    await click(row(c, TOOL.id));
    expect(c.querySelector('.info-panel')!.textContent).toContain('With the key above it. Turns that name claude and no saved agent use it.');
    expect(row(c, TOOL.id).querySelector('.act-remove')).toBeNull();
    await click(row(c, AGENT.id));
    expect(c.querySelector('.info-panel')!.textContent).toContain('With its agent: Writer');
    await click(c.querySelector('.key-open-agent'));
    await flushTurns();
    expect(window.location.pathname + window.location.hash).toBe(`/agents#${AGENT.agent}`);
    expect(c.querySelector(`[data-agent="${AGENT.agent}"]`)!.classList.contains('on')).toBe(true);
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('Writer');
    expect(c.querySelector(`[data-agent="${AGENT.agent}"] .act-remove`)).not.toBeNull();
    // Closing the detail clears it from the address; the address opens it again.
    await click(c.querySelector('.info-close'));
    expect(window.location.hash).toBe('');
    window.history.replaceState(null, '', `/agents#${AGENT.agent}`);
    await act(async () => void window.dispatchEvent(new HashChangeEvent('hashchange')));
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('Writer');
  });
});

describe('a refusal', () => {
  const RULE = 'key_00000000000000bb forbid permissions';
  const refusal = (action: string, why = 'key_00000000000000bb forbids it') => ({ error: `The key ci may not ${action}: ${why}.`, action, rule: RULE, side: 'asker', chain: ['key_00000000000000bb', ROOT.id] });

  it("shows the API's words in the list and in the form", async () => {
    service([], (m, p) => (p === '/api/v0/keys' ? json(refusal(m === 'POST' ? 'createKey' : 'listKeys'), 403) : undefined));
    const c = await open();
    expect(c.querySelector('.pg-main .form-error')?.textContent).toContain('The key ci may not listKeys: key_00000000000000bb forbids it.');
    await click(c.querySelector('.new-key'));
    await flushTurns();
    await type(c.querySelector('[name="key-name"]'), 'x');
    await submit(c);
    expect(c.querySelector('.key-refused')?.textContent).toBe(`The key ci may not createKey: key_00000000000000bb forbids it. The line: ${refusal('createKey').rule}.`);
  });

  it('a refusal with a rule at sign-in ends it with those words; any other 403 is left as before', async () => {
    const c = { address: BASE, token: 't' };
    const words = `${refusal('listSessions').error} The line: ${refusal('listSessions').rule}.`;
    service([], (_m, p) => (p === '/api/v0/sessions' ? json(refusal('listSessions'), 403) : undefined));
    expect(await checkConnection(c, BASE)).toBe(`AgentBus refused this key: ${words.replace(/\.$/, '')}. Run \`agentbus open\` for a new sign-in link.`);
    await expect(new LiveDataSource({ baseUrl: BASE, token: 't' }).getSessions()).rejects.toThrow(words);
    service([], (_m, p) => (p === '/api/v0/sessions' ? json({ error: 'forbidden origin' }, 403) : undefined));
    expect(await checkConnection(c, BASE)).toBe(`AgentBus at ${BASE} answered 403.`);
  });
});
