// @vitest-environment jsdom
// AgentBus's own keys (/keys, 0.7.3): the tree of keys, agents' keys
// told apart, a key made by name with optional lines, lines changed with the
// version read (a 409 keeps what was typed), a revoke that first shows what it
// ends and what goes on, a week's cost on a row, a refusal that names its
// line, and an older service that shows none of it.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ApiKey, keyTree, policyWords, takesKeyPolicy } from '../data/apiKeys';
import { checkConnection } from '../data/connection';
import { LiveDataSource } from '../data/LiveDataSource';
import { click, flushTurns, render, unmountAll, untilPopstate } from './helpers';

const BASE = 'http://cockpit.test';
// A fake value: no one's key.
const VALUE = `abp_${'0f'.repeat(32)}`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// The description as 0.7.3 generates it: a key's PATCH, what it made, and the
// calling key. Costs beside it.
const NEW = {
  paths: {
    '/api/v0/keys': { get: {}, post: {} },
    '/api/v0/keys/me': { get: {} },
    '/api/v0/keys/{id}': { get: {}, patch: {}, delete: {} },
    '/api/v0/keys/{id}/made': { get: {} },
    '/api/v0/costs': { get: {} },
  },
};
// A service before it: keys with no lines that change.
const OLDER = { paths: { '/api/v0/keys': { get: {}, post: {} } } };

const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', created: '2026-12-22T08:00:00Z', policy: {}, version: 1, inherits: [] };
const CHILD: ApiKey = { id: 'key_00000000000000bb', name: 'ci', created: '2026-12-22T09:00:00Z', policy: { allow: [{ action: 'read' }], forbid: [{ action: 'permissions' }] }, version: 3, made_by: ROOT.id, inherits: [ROOT.id] };
const NONE: ApiKey = { id: 'key_00000000000000cc', name: 'nothing', created: '2026-12-22T09:00:00Z', policy: { allow: [] }, version: 1, made_by: ROOT.id, inherits: [ROOT.id] };
const AGENT: ApiKey = { id: 'key_00000000000000dd', name: 'Writer', created: '2026-12-22T10:00:00Z', policy: {}, version: 1, made_by: ROOT.id, inherits: [ROOT.id], agent: 'a_0123456789abcdef' };
const SIGNIN: ApiKey = { id: 'key_00000000000000ee', name: 'cockpit, Chrome, Dec 22', created: '2026-12-22T08:00:00Z', policy: {}, version: 1, made_by: ROOT.id, inherits: [ROOT.id], signin: true };
const ALL = [ROOT, CHILD, NONE, AGENT, SIGNIN];

const MADE = {
  ends: { keys: [CHILD], agents: [{ id: AGENT.agent, name: 'Writer', key_id: AGENT.id }], ons: [] },
  goes_on: { turns: [{ id: 't_0123456789abcdef', session: 's_0123456789abcdef', state: 'working', asked: '2026-12-22T11:00:00Z' }], ons: [] },
};

// A fake service. on answers a call before the usual answer.
function service(openapi: unknown, keys: ApiKey[] = ALL, on: (method: string, path: string, body?: Record<string, unknown>) => Response | undefined = () => undefined) {
  const calls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
  const kept = keys.map((k) => ({ ...k }));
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
      if (path === '/api/v0/openapi.json') return json(openapi);
      if (path === '/api/v0/version') return json({ version: 'dev' });
      if (path === '/api/v0/sessions') return json({ store: 'st', seq: 1, sessions: [] });
      if (path === '/api/v0/secrets') return json({ secrets: [] });
      if (path === '/api/v0/keys/me') return json(kept.find((k) => k.id === SIGNIN.id) ?? kept[0]);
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
      const one = /^\/api\/v0\/keys\/(key_\w+)(\/made)?$/.exec(path);
      if (one && one[2]) return json(MADE);
      if (one && method === 'PATCH') {
        const k = kept.find((x) => x.id === one[1])!;
        if (body.version !== k.version) return json({ error: "the key's policy changed since that version: read it again", version: k.version }, 409);
        Object.assign(k, { policy: body.policy, version: k.version! + 1 });
        return json({ ...k, warnings: body.policy.allow?.some((r: { on?: string }) => r.on === 'Agent::Ghost') ? ['Agent::Ghost names no agent yet'] : undefined });
      }
      if (one && method === 'DELETE') {
        const at = kept.findIndex((k) => k.id === one[1]);
        if (at < 0) return json({ error: 'no such key, or it is already revoked' }, 404);
        kept.splice(at, 1);
        return new Response(null, { status: 204 });
      }
      return json({ error: 'not found' }, 404);
    }),
  );
  return { calls, kept };
}

async function open() {
  window.history.replaceState(null, '', '/keys');
  const r = await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 't' })} />);
  await flushTurns();
  return r.container;
}

const follow = async (el: Element | null | undefined) => {
  if (!el) throw new Error('nothing to follow');
  await act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
  await flushTurns();
};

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
    const s = service(NEW);
    const c = await open();
    await click(c.querySelector('.new-key'));
    await flushTurns();
    // The cockpit is signed in with a sign-in: the key it acts with is above.
    expect(c.querySelector('.key-new .key-inherits')?.textContent).toContain(`What first key, ${ROOT.id}, may do. Keeps everything the keys above it allow.`);
    expect(c.querySelector('.key-new select, .key-new [name="policy"]')).toBeNull();
    expect(make(c).disabled).toBe(true);
    await type(c.querySelector('[name="key-name"]'), 'ci');
    await submit(c);
    expect(posts(s).map((x) => x.body)).toEqual([{ name: 'ci' }]);
  });

  it('sends the lines a person adds, as written, and refuses anything but allow and forbid', async () => {
    const s = service(NEW);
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
    service(NEW);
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
    service(NEW);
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
    service(NEW, ALL, (m) => (m === 'POST' ? json({ error: 'too many keys' }, 409) : undefined));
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
    service(NEW, ALL, (m) => (m === 'POST' && refuse ? json({ error: 'too many keys' }, 409) : undefined));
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
    const { calls } = service(NEW);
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
    expect(c.querySelector('.key-slow')?.textContent).toContain('A key may have been made.');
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
    service(NEW, ALL, (m, p) => (m === 'POST' && p === '/api/v0/keys' ? new Response(`${VALUE} is not JSON`, { status: 201 }) : undefined));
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
  it('is the tree it is, with agents, sign-ins and the root told apart', async () => {
    service(NEW);
    const c = await open();
    const kinds = [...c.querySelectorAll('[data-key]')].map((r) => [r.getAttribute('data-key'), r.querySelector('.row-ic [role="img"]')?.getAttribute('aria-label')]);
    expect(kinds).toEqual([
      [ROOT.id, 'The root key'],
      [CHILD.id, 'An API key'],
      [NONE.id, 'An API key'],
      [AGENT.id, "An agent's key"],
      [SIGNIN.id, 'A cockpit sign-in'],
    ]);
    // Every key below the root is set in under it.
    const setIn = (id: string) => (row(c, id) as HTMLElement).style.getPropertyValue('--in');
    expect(setIn(ROOT.id)).toBe('');
    expect(setIn(CHILD.id)).toBe('1.25rem');
    expect(keyTree(ALL).map((n) => [n.k.id, n.below.map((b) => b.k.id)])).toEqual([[ROOT.id, [CHILD.id, NONE.id, AGENT.id, SIGNIN.id]]]);
    // A sign-in has no lines of its own to change.
    expect(row(c, SIGNIN.id).querySelector('.act-edit')).toBeNull();
    // A click shows the rest: its id, and the keys above it.
    await click(row(c, CHILD.id));
    expect(c.querySelector('.info-panel code')?.textContent).toBe(CHILD.id);
    expect(c.querySelector('.info-panel')?.textContent).toContain(`first key, ${ROOT.id}`);
    await click(row(c, AGENT.id));
    expect(c.querySelector('.info-panel')?.textContent).toContain('It has no value');
  });

  it('says no allow and an empty allow apart', async () => {
    service(NEW);
    const c = await open();
    expect(lines(c, AGENT.id)).toEqual(['all its maker may', '—']);
    expect(lines(c, NONE.id)).toEqual(['nothing', '—']);
    expect(lines(c, CHILD.id)).toEqual(['read', 'change permissions']);
    expect(policyWords(undefined)).toEqual(['Its lines cannot be read, so it allows nothing.']);
    expect(policyWords({ allow: [{ action: 'read' }, { what: 'odd' } as never] })).toEqual(['Allows only: read and {"what":"odd"}.']);
  });

  it("shows a week's cost on a row, and says what is not counted, never as $0", async () => {
    const s = service(NEW);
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
    const s = service(NEW);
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
    const s = service(NEW);
    const c = await open();
    // Someone else changes it after it was read.
    const k = s.kept.find((x) => x.id === CHILD.id)!;
    Object.assign(k, { version: 4, policy: { allow: [] } });
    const typed = '{"forbid": [{"action": "send"}]}';
    await edit(c, CHILD.id, typed);
    await save(c, CHILD.id);
    await flushTurns();
    expect(row(c, CHILD.id).querySelector('.key-refused')?.textContent).toBe("the key's policy changed since that version: read it again");
    expect(row(c, CHILD.id).querySelector('.key-stale')?.textContent).toContain('Its lines now, version 4: Allows nothing.');
    expect((row(c, CHILD.id).querySelector('[name="lines"]') as HTMLTextAreaElement).value).toBe(typed);
    await save(c, CHILD.id);
    await flushTurns();
    expect(s.calls.filter((x) => x.method === 'PATCH').map((x) => x.body!.version)).toEqual([3, 4]);
    expect(row(c, CHILD.id).querySelector('.key-stale')).toBeNull();
  });
});

describe('revoking a key', () => {
  const ask = (c: HTMLElement) => c.querySelector('.key-revoke-ask');
  it('shows what ends and what goes on before it asks, and opens a turn that goes on', async () => {
    const s = service(NEW);
    const c = await open();
    await click(row(c, ROOT.id).querySelector('.act-remove'));
    await flushTurns();
    expect(s.calls.some((x) => x.path === `/api/v0/keys/${ROOT.id}/made`)).toBe(true);
    expect(ask(c)?.querySelector('.key-ends')?.textContent).toContain(`key ci, ${CHILD.id}; agent Writer`);
    expect([...ask(c)!.querySelectorAll('.nd-note > p')].map((p) => p.textContent)).toEqual(['It stops working now, with every key below it.', 'This cannot be undone: make a new key instead.']);
    expect(ask(c)?.querySelector('.key-goes-on')?.textContent).toBe('t_0123456789abcdef (working). Open one to stop it.');
    expect(ask(c)?.textContent).toContain('This cockpit is signed in with a key below it.');
    expect(s.calls.some((x) => x.method === 'DELETE')).toBe(false);
    await click(ask(c)?.querySelector('.key-open-turn'));
    await flushTurns();
    expect(window.location.pathname).toBe('/');
  });

  it('revokes, then reads the list again', async () => {
    const s = service(NEW);
    const c = await open();
    await click(row(c, NONE.id).querySelector('.act-remove'));
    await flushTurns();
    expect(ask(c)?.textContent).not.toContain('signed in');
    await click([...ask(c)!.querySelectorAll('button')].find((b) => b.textContent === 'Remove')!);
    await flushTurns();
    expect(s.calls.filter((x) => x.method === 'DELETE').map((x) => x.path)).toEqual([`/api/v0/keys/${NONE.id}`]);
    expect(row(c, NONE.id)).toBeNull();
  });

  it("offers no Remove on an agent's own key: the agent is what is removed", async () => {
    service(NEW);
    const c = await open();
    expect(row(c, AGENT.id).querySelector('.act-remove')).toBeNull();
    expect(row(c, NONE.id).querySelector('.act-remove')).not.toBeNull();
  });

  it("an agent's key says it ends with its agent, and opens that agent, where it is removed", async () => {
    const agent = { id: AGENT.agent, name: 'Writer', harness: 'claude', access: 'subscription', mode: 'copy', key_id: AGENT.id, ready: true };
    const TOOL: ApiKey = { ...AGENT, id: 'key_00000000000000ce', name: 'agent claude', agent: 'claude' };
    service(NEW, [...ALL, TOOL], (method, path) => (method === 'GET' && path === '/api/v0/agents' ? json({ agents: [agent] }) : undefined));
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
    service(NEW, [], (m, p) => (p === '/api/v0/keys' ? json(refusal(m === 'POST' ? 'createKey' : 'listKeys'), 403) : undefined));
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
    service(NEW, [], (_m, p) => (p === '/api/v0/sessions' ? json(refusal('listSessions'), 403) : undefined));
    expect(await checkConnection(c, BASE)).toBe(`AgentBus refused this key: ${words.replace(/\.$/, '')}. Run \`agentbus open\` for a new sign-in link.`);
    await expect(new LiveDataSource({ baseUrl: BASE, token: 't' }).getSessions()).rejects.toThrow(words);
    service(OLDER, [], (_m, p) => (p === '/api/v0/sessions' ? json({ error: 'forbidden origin' }, 403) : undefined));
    expect(await checkConnection(c, BASE)).toBe(`AgentBus at ${BASE} answered 403.`);
  });
});

describe('a key in the address', () => {
  it('keeps /keys#<id> in step with the detail, refusal links, Back/Forward and revoke', async () => {
    const RULE = `${CHILD.id} forbid permissions`;
    service(NEW, ALL, (m, p) =>
      m === 'PATCH' && p === `/api/v0/keys/${CHILD.id}`
        ? json({ error: `The key ci may not updateKey: ${CHILD.id} forbids it.`, action: 'updateKey', rule: RULE, side: 'asker', chain: [CHILD.id, ROOT.id] }, 403)
        : undefined,
    );
    const c = await open();
    // Picking a row puts its id in the address; closing clears it.
    await click(row(c, CHILD.id));
    expect(window.location.pathname + window.location.hash).toBe(`/keys#${CHILD.id}`);
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('ci');
    await click(c.querySelector('.info-close'));
    expect(window.location.hash).toBe('');
    expect(c.querySelector('.info-panel')).toBeNull();

    // A second click on the row and Esc also close the detail and clear the address.
    await click(row(c, CHILD.id));
    expect(window.location.hash).toBe(`#${CHILD.id}`);
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('ci');
    await click(row(c, CHILD.id));
    expect(window.location.hash).toBe('');
    expect(c.querySelector('.info-panel')).toBeNull();
    await click(row(c, CHILD.id));
    expect(window.location.hash).toBe(`#${CHILD.id}`);
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('ci');
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(window.location.hash).toBe('');
    expect(c.querySelector('.info-panel')).toBeNull();

    // A refusal link on the page opens the key, closes cleanly, and opens it again.
    await click(row(c, CHILD.id).querySelector('.act-edit'));
    await type(row(c, CHILD.id).querySelector('[name="lines"]'), '{"forbid": []}');
    await click(row(c, CHILD.id).querySelector('.key-save'));
    await flushTurns();
    const link = () => row(c, CHILD.id).querySelector('.key-refused a.key-link');
    await follow(link());
    expect(window.location.pathname + window.location.hash).toBe(`/keys#${CHILD.id}`);
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('ci');
    await click(c.querySelector('.info-close'));
    expect(window.location.hash).toBe('');
    expect(c.querySelector('.info-panel')).toBeNull();
    await follow(link());
    expect(window.location.pathname + window.location.hash).toBe(`/keys#${CHILD.id}`);
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('ci');

    // Back and Forward move between the list and pushed /keys#<id> entries,
    // including a popstate-only history move.
    await untilPopstate(() => window.history.back(), 'Back from /keys#<id> to /keys');
    expect(window.location.hash).toBe('');
    expect(c.querySelector('.info-panel')).toBeNull();
    await untilPopstate(() => window.history.forward(), 'Forward to /keys#<id>');
    expect(window.location.hash).toBe(`#${CHILD.id}`);
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('ci');
    await act(async () => {
      window.history.replaceState(null, '', `/keys#${ROOT.id}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('first key');

    // Revoking a key opened from the address closes its detail, clears its id
    // from the address, and shows no missing-key warning.
    window.history.replaceState(null, '', `/keys#${NONE.id}`);
    await act(async () => void window.dispatchEvent(new HashChangeEvent('hashchange')));
    await flushTurns();
    expect(window.location.hash).toBe(`#${NONE.id}`);
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('nothing');
    await click(row(c, NONE.id).querySelector('.act-remove'));
    await flushTurns();
    await click([...c.querySelectorAll('.key-revoke-ask button')].find((b) => b.textContent === 'Remove')!);
    await flushTurns();
    expect(c.querySelector('.info-panel')).toBeNull();
    expect(window.location.hash).toBe('');
    expect(c.querySelector('.pg-main > .form-warn')).toBeNull();
  });

  it('clears a missing-key warning when another key is picked or Back leaves that address', async () => {
    const MISSING = 'key_00000000000000ff';
    service(NEW);
    window.history.replaceState(null, '', '/keys');
    window.history.pushState(null, '', `/keys#${MISSING}`);
    const r = await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 't' })} />);
    await flushTurns();
    const c = r.container;
    expect(c.querySelector('.form-warn')?.textContent).toContain(`${MISSING} is not in the list`);
    // Back to /keys drops the warning.
    await untilPopstate(() => window.history.back(), 'Back from missing key hash');
    expect(window.location.hash).toBe('');
    expect(c.querySelector('.form-warn')).toBeNull();
    // Forward brings the warning back; clicking a listed row replaces it with that key.
    await untilPopstate(() => window.history.forward(), 'Forward to missing key hash');
    expect(c.querySelector('.form-warn')?.textContent).toContain(`${MISSING} is not in the list`);
    await click(row(c, ROOT.id));
    expect(window.location.hash).toBe(`#${ROOT.id}`);
    expect(c.querySelector('.form-warn')).toBeNull();
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('first key');
  });
});

describe('a service older than 0.7.3', () => {
  it('is told by its description alone', () => {
    expect(takesKeyPolicy(NEW)).toBe(true);
    expect(takesKeyPolicy(OLDER)).toBe(false);
    expect(takesKeyPolicy({ paths: {} })).toBe(false);
    expect(takesKeyPolicy(undefined)).toBe(false);
  });

  it('has no API keys page in the nav, and never reads the keys', async () => {
    const { calls } = service(OLDER);
    const c = await open();
    expect(c.querySelector('.side-links a[href="/keys"]')).toBeNull();
    expect(c.querySelector('.new-key')).toBeNull();
    expect(calls.some((x) => x.path.startsWith('/api/v0/keys') || x.path.startsWith('/api/v0/costs'))).toBe(false);
  });
});
