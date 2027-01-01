// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Cockpit, resetSignInCode } from '../Cockpit';
import { act } from 'react';
import { CHECK_TIMEOUT_MS, exchangeSignInCode, NOT_ITS_ADDRESS, SIGN_IN_ENDED, SIGN_IN_EXPIRED } from '../data/connection';
import { click, ev, flush, render, unmountAll } from './helpers';

// The cockpit served by agentbus up: index.html carries the marker, the API
// is the page's own origin, and the sign-in link is /?t=<code>.

const TOKEN = 'tok-signin-5678';
const CODE = 'code-0123456789abcdef';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function openStream(signal?: AbortSignal | null): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

const summary = {
  id: 'live-abc', agent: 'claude', folder: '/w', started: '2026-11-05T09:00:00Z', last: '2026-11-05T09:10:00Z',
  open: true, turns: 1, usage: { input_tokens: 1, output_tokens: 1 },
};
const events = [
  ev({ seq: 1, session: 'live-abc', kind: 'session.registered', agent: 'claude', folder: '/w' }),
  ev({ seq: 2, session: 'live-abc', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'live prompt' }),
  ev({ seq: 3, session: 'live-abc', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
];

// agentbus: the code trades once for TOKEN; every other call needs TOKEN.
function fakeAgentbus(codeWorks = true) {
  const calls: { url: string; method: string; auth: string | null; body?: string }[] = [];
  let used = false;
  const fn = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const auth = new Headers(init?.headers).get('Authorization');
    calls.push({ url: input, method: init?.method ?? 'GET', auth, body: init?.body as string | undefined });
    if (url.pathname === '/api/v0/signin') {
      const { code } = JSON.parse(String(init?.body));
      if (!codeWorks || used || code !== CODE) return json({ error: 'the sign-in code is wrong, used or expired' }, 401);
      used = true;
      return json({ token: TOKEN });
    }
    if (auth !== `Bearer ${TOKEN}`) return json({ error: 'unauthorized' }, 401);
    if (url.pathname === '/api/v0/sessions') return json({ store: 'st_1', seq: 3, sessions: [summary] });
    if (url.pathname === '/api/v0/events') return openStream(init?.signal);
    if (url.pathname === '/api/v0/turns' && url.searchParams.get('session') === 'live-abc') {
      return json({
        store: 'st_1', seq: 3,
        turns: [{ id: 'T1', session: 'live-abc', agent: 'claude', folder: '/w', started_seq: 2,
          started: events[1].time, ended: events[2].time, state: 'finished', outcome: 'finished', usage: null,
          cost_usd: 0, cost_complete: false }],
        next_before: null,
      });
    }
    // The single turn carries the whole prompt and reply (the list carries neither).
    if (/^\/api\/v0\/turns\/[^/]+$/.test(url.pathname)) {
      return json({ store: 'st_1', seq: 3, turn: { id: 'T1', session: 'live-abc', state: 'finished', prompt: 'live prompt' } });
    }
    if (url.pathname === '/api/v0/sessions/live-abc/events') return json({ store: 'st_1', events: events.slice(1), next_after: null });
    return json({}, 404);
  });
  return { fn, calls };
}

function served(on: boolean) {
  document.head.querySelectorAll('meta[name="agentbus"]').forEach((m) => m.remove());
  if (on) {
    const m = document.createElement('meta');
    m.name = 'agentbus';
    m.content = 'served';
    document.head.appendChild(m);
  }
}

async function settle() {
  for (let i = 0; i < 6; i++) await flush();
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  resetSignInCode();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  served(false);
  window.history.replaceState(null, '', '/');
});

describe('Served by agentbus', () => {
  it('the sign-in link signs in once, with no connect screen, and leaves no code in the address', async () => {
    served(true);
    window.history.replaceState(null, '', `/?t=${CODE}`);
    const svc = fakeAgentbus();
    vi.stubGlobal('fetch', svc.fn);
    const r = await render(<Cockpit />);
    // The code left the address bar at once.
    expect(window.location.search).toBe('');
    await settle();

    expect(r.container.querySelector('form.connect')).toBeNull();
    const bubbles = Array.from(r.container.querySelectorAll('.tb .bubble')).map((b) => b.textContent);
    expect(bubbles).toEqual(['live prompt']);
    const trades = svc.calls.filter((c) => new URL(c.url).pathname === '/api/v0/signin');
    expect(trades).toHaveLength(1);
    expect(trades[0].method).toBe('POST');
    expect(new URL(trades[0].url).origin).toBe(window.location.origin);
    expect(JSON.parse(trades[0].body!)).toEqual({ code: CODE });
    // Every other call goes to the page's own origin with the token.
    for (const c of svc.calls.filter((c) => c !== trades[0])) {
      expect(new URL(c.url).origin).toBe(window.location.origin);
      expect(c.auth).toBe(`Bearer ${TOKEN}`);
      expect(c.url).not.toContain(CODE);
    }
    expect(sessionStorage.getItem('agentbus.token')).toBe(TOKEN);
    expect(sessionStorage.getItem('agentbus.address')).toBe(window.location.origin);
    expect(localStorage.length).toBe(0);
    expect(window.location.href).not.toContain(TOKEN);
    r.unmount();
  });

  it('a used or expired code shows the connect screen on this address, with how to get a new link', async () => {
    served(true);
    window.history.replaceState(null, '', `/machines?t=${CODE}`);
    const svc = fakeAgentbus(false);
    vi.stubGlobal('fetch', svc.fn);
    const r = await render(<Cockpit />);
    await settle();

    expect(window.location.pathname).toBe('/machines');
    expect(window.location.search).toBe('');
    expect(r.container.querySelector('form.connect')).not.toBeNull();
    // Its command shows as code, never with backticks.
    expect(r.container.querySelector('.connect-error')?.textContent).toBe(SIGN_IN_EXPIRED.replace(/`/g, ''));
    expect(r.container.querySelector('.connect-error code')?.textContent).toBe('agentbus open');
    expect((r.container.querySelector('input[name="address"]') as HTMLInputElement).value).toBe(window.location.origin);
    expect(r.container.querySelector('.connect-hint')?.textContent).toContain('For a new sign-in link, in a terminal, run agentbus open.');
    expect(sessionStorage.getItem('agentbus.token')).toBeNull();
    r.unmount();
  });

  it('with no code it offers this address and how to get a link', async () => {
    served(true);
    const svc = fakeAgentbus();
    vi.stubGlobal('fetch', svc.fn);
    const r = await render(<Cockpit />);
    await settle();
    expect(svc.calls).toHaveLength(0);
    expect((r.container.querySelector('input[name="address"]') as HTMLInputElement).value).toBe(window.location.origin);
    expect(r.container.querySelector('.connect-hint')).not.toBeNull();
    r.unmount();
  });

  it('tells the user to run agentbus open in a terminal', async () => {
    served(true);
    const svc = fakeAgentbus();
    vi.stubGlobal('fetch', svc.fn);
    const r = await render(<Cockpit />);
    await settle();
    const hint = r.container.querySelector('.connect-hint');
    expect(hint?.textContent).toContain('in a terminal, run agentbus open');
    expect(hint?.querySelector('code')?.textContent).toBe('agentbus open');
    r.unmount();
  });
});

describe('From the dev server', () => {
  it('ignores a t parameter and works as before', async () => {
    served(false);
    window.history.replaceState(null, '', `/?t=${CODE}`);
    const svc = fakeAgentbus();
    vi.stubGlobal('fetch', svc.fn);
    const r = await render(<Cockpit />);
    await settle();
    expect(svc.calls).toHaveLength(0);
    expect(window.location.search).toBe(`?t=${CODE}`);
    expect((r.container.querySelector('input[name="address"]') as HTMLInputElement).value).toBe('http://127.0.0.1:8787');
    // The same one line on where the token comes from, without the served words.
    expect(r.container.querySelector('.connect-hint')?.textContent).toContain('the file token in the data folder agentbus up printed when it started');
    expect(r.container.querySelector('.connect-hint')?.textContent).not.toContain('For a new sign-in link');
    r.unmount();
  });

  it('tells the user to run agentbus open in a terminal for a new sign-in link', async () => {
    served(false);
    const svc = fakeAgentbus();
    vi.stubGlobal('fetch', svc.fn);
    const r = await render(<Cockpit />);
    await settle();
    const hint = r.container.querySelector('.connect-hint');
    expect(hint?.textContent).toContain('in a terminal, agentbus open makes a new one');
    const codes = Array.from(hint?.querySelectorAll('code') ?? []).map((c) => c.textContent);
    expect(codes).toContain('agentbus up');
    expect(codes).toContain('agentbus open');
    r.unmount();
  });
});

describe('exchangeSignInCode timeouts', () => {
  const ADDR = 'http://127.0.0.1:8787';

  it('times out with the timeout sentence when fetch never answers', async () => {
    vi.useFakeTimers();
    let aborted = false;
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('aborted', 'AbortError'));
        });
      })),
    );
    const pending = exchangeSignInCode(ADDR, CODE);
    await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS);
    expect(aborted).toBe(true);
    expect(await pending).toEqual({
      error: `AgentBus at ${ADDR} did not answer within ${CHECK_TIMEOUT_MS / 1000} seconds.`,
    });
  });

  it('times out when the response headers arrive but the body never ends', async () => {
    vi.useFakeTimers();
    let aborted = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: string, init?: RequestInit) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
        });
        return {
          status: 200,
          ok: true,
          json: () => new Promise<unknown>(() => {}),
        } as unknown as Response;
      }),
    );
    const pending = exchangeSignInCode(ADDR, CODE);
    await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS);
    expect(aborted).toBe(true);
    expect(await pending).toEqual({
      error: `AgentBus at ${ADDR} did not answer within ${CHECK_TIMEOUT_MS / 1000} seconds.`,
    });
  });
});

// The cockpit agentbus up serves, given a key's value: the browser keeps a
// sign-in of it. Signing out ends that sign-in, and an old one leads back here.
const KEY = `abp_${'0e'.repeat(32)}`;
const KEY_ID = 'key_00000000000000aa';
const SIGNIN_ID = 'si_00000000000000e1';
type On = (method: string, path: string, token: string) => Response | Promise<Response> | undefined;

function keyService(on: On = () => undefined) {
  const calls: { method: string; path: string; token: string; url: string }[] = [];
  let ended = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const { pathname: path } = new URL(input);
      const method = init?.method ?? 'GET';
      const token = (new Headers(init?.headers).get('Authorization') ?? '').replace('Bearer ', '');
      calls.push({ method, path, token, url: input });
      const own = await on(method, path, token);
      if (own) return own;
      if (path === '/api/v0/signin') return JSON.parse(String(init?.body)).code === CODE ? json({ token: TOKEN }) : json({ error: 'used' }, 401);
      if (token !== KEY && (token !== TOKEN || ended)) return json({ error: 'a valid bearer token is required' }, 401);
      if (path === '/api/v0/signin/codes') return json({ code: CODE });
      if (path === '/api/v0/keys/me') return json({ id: KEY_ID, name: 'first key', policy: {}, version: 1, inherits: [], ...(token === TOKEN ? { signin: { id: SIGNIN_ID, key: KEY_ID, label: 'cockpit, Chrome, Dec 28' } } : {}) });
      if (method === 'DELETE' && path === `/api/v0/keys/${KEY_ID}/signins/${SIGNIN_ID}`) {
        ended = true;
        return new Response(null, { status: 204 });
      }
      if (path === '/api/v0/sessions') return json({ store: 'st_1', seq: 0, sessions: [] });
      if (path === '/api/v0/events') return openStream(init?.signal);
      return json({ error: 'not found' }, 404);
    }),
  );
  return { calls, count: (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path).length };
}

async function paste(c: HTMLElement, value: string) {
  const input = c.querySelector('input[name="token"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => void c.querySelector('form.connect')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await settle();
}
const error = (c: HTMLElement) => c.querySelector('.connect-error')?.textContent;
const said = (words: string) => words.replace(/`/g, '');
const kept = () => sessionStorage.getItem('agentbus.token');
const everywhere = () => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }) + window.location.href + document.documentElement.outerHTML;
const SIGN_OUT = `/api/v0/keys/${KEY_ID}/signins/${SIGNIN_ID}`;

describe('a pasted key', () => {
  beforeEach(() => served(true));
  afterEach(unmountAll);

  it('is changed for a sign-in: the browser keeps that, and the key nowhere', async () => {
    const s = keyService();
    const { container: c } = await render(<Cockpit />);
    await paste(c, KEY);
    expect(c.querySelector('form.connect')).toBeNull();
    expect(kept()).toBe(TOKEN);
    expect(everywhere()).not.toContain(KEY);
    // The key is sent for its check and for the code, and never in an address.
    expect(s.calls.find((x) => x.path === '/api/v0/signin/codes')).toMatchObject({ method: 'POST', token: KEY });
    expect(s.calls.find((x) => x.path === '/api/v0/events')?.token).toBe(TOKEN);
    expect(s.calls.some((x) => x.url.includes(KEY) || x.url.includes(TOKEN) || x.url.includes(CODE))).toBe(false);
  });

  it('that may not make a code says so in the words of the service, and is kept only when the person says', async () => {
    const words = 'The key ci may not newSignInCode: key_00000000000000bb forbids it.';
    const s = keyService((_m, p) => (p === '/api/v0/signin/codes' ? json({ error: words, rule: 'key_00000000000000bb forbid permissions' }, 403) : undefined));
    const { container: c } = await render(<Cockpit />);
    await paste(c, KEY);
    expect(c.querySelector('form.connect')).not.toBeNull();
    expect(kept()).toBeNull();
    expect(c.querySelector('.connect-cannot')?.textContent).toBe(
      `${words} The line: key_00000000000000bb forbid permissions. You can use the key itself: this tab then keeps it until you sign out or close the tab.`,
    );
    await click(c.querySelector('.connect-keep'));
    await settle();
    expect(c.querySelector('form.connect')).toBeNull();
    expect(kept()).toBe(KEY);
    // Signing out of a key forgets it, and ends nothing on the service.
    await click(c.querySelector('button.disconnect'));
    await settle();
    expect(kept()).toBeNull();
    expect(error(c)).toBeUndefined();
    expect(s.calls.some((x) => x.method === 'DELETE')).toBe(false);
  });

  it('for a service at another address asks for no code: that one trades it for no other page', async () => {
    served(false);
    const s = keyService();
    const { container: c } = await render(<Cockpit />);
    await paste(c, KEY);
    expect(c.querySelector('.connect-cannot')?.textContent).toContain(NOT_ITS_ADDRESS);
    expect(kept()).toBeNull();
    expect(s.count('POST', '/api/v0/signin/codes')).toBe(0);
  });

  it('whose code the service does not take from this page says so too', async () => {
    keyService((_m, p) => (p === '/api/v0/signin' ? json({ error: "a sign-in code is taken only from this service's own address" }, 403) : undefined));
    const { container: c } = await render(<Cockpit />);
    await paste(c, KEY);
    expect(c.querySelector('.connect-cannot')?.textContent).toContain(NOT_ITS_ADDRESS);
    expect(kept()).toBeNull();
  });

  it('is not kept when the service fails: no offer, only its words', async () => {
    keyService((_m, p) => (p === '/api/v0/signin/codes' ? json({ error: 'the store could not be read' }, 500) : undefined));
    const { container: c } = await render(<Cockpit />);
    await paste(c, KEY);
    expect(error(c)).toBe('the store could not be read');
    expect(c.querySelector('.connect-keep')).toBeNull();
    expect(kept()).toBeNull();
  });
});

describe('signing out', () => {
  beforeEach(() => served(true));
  afterEach(unmountAll);

  it('ends the sign-in on the service first, then forgets the token here', async () => {
    let answer: (() => void) | undefined;
    const s = keyService((m) => (m === 'DELETE' ? new Promise<undefined>((r) => (answer = () => r(undefined))) as never : undefined));
    const { container: c } = await render(<Cockpit />);
    await paste(c, KEY);
    const button = () => c.querySelector('button.disconnect');
    expect(button()?.textContent).toBe('Sign out');
    await click(button());
    await settle();
    expect(button()?.textContent).toBe('Signing out…');
    expect(kept()).toBe(TOKEN);
    // A second press asks nothing more.
    await click(button());
    await settle();
    await act(async () => answer!());
    await settle();
    expect(s.calls.filter((x) => x.method === 'DELETE')).toEqual([expect.objectContaining({ path: SIGN_OUT, token: TOKEN })]);
    expect(kept()).toBeNull();
    expect(c.querySelector('form.connect')).not.toBeNull();
    expect(error(c)).toBeUndefined();
  });

  it('from this browser\'s row on the API keys page does the same', async () => {
    const s = keyService((m, p) => {
      if (p === '/api/v0/keys') return json({ keys: [{ id: KEY_ID, name: 'first key', policy: {}, version: 1, inherits: [] }] });
      if (m === 'GET' && p === `/api/v0/keys/${KEY_ID}/signins`) return json({ signins: [{ id: SIGNIN_ID, key: KEY_ID, label: 'cockpit, Chrome, Dec 28' }] });
      return undefined;
    });
    window.history.replaceState(null, '', '/keys');
    const { container: c } = await render(<Cockpit />);
    await paste(c, KEY);
    await click(c.querySelector(`[data-signin="${SIGNIN_ID}"] .act-signout`));
    expect(c.querySelector('.key-signout-ask')?.textContent).toContain('This browser is signed out now.');
    await click(c.querySelector('.key-signout-ask .confirm-go'));
    await settle();
    expect(s.count('DELETE', SIGN_OUT)).toBe(1);
    expect(kept()).toBeNull();
    expect(c.querySelector('form.connect')).not.toBeNull();
    expect(error(c)).toBeUndefined();
  });

  it('forgets the token when the service does not end it, and says so', async () => {
    keyService((m) => (m === 'DELETE' ? json({ error: 'the store could not be written' }, 500) : undefined));
    const { container: c } = await render(<Cockpit />);
    await paste(c, KEY);
    await click(c.querySelector('button.disconnect'));
    await settle();
    expect(kept()).toBeNull();
    expect(error(c)).toBe('This browser forgot its sign-in, but AgentBus did not end it: the store could not be written. Sign it out on the API keys page.');
    expect(everywhere()).not.toContain(TOKEN);
  });
});

describe('a sign-in from before the upgrade', () => {
  afterEach(unmountAll);

  it.each(['/', '/keys', '/machines'])('at %s leads to the sign-in page, once, with how to get a link', async (path) => {
    served(true);
    sessionStorage.setItem('agentbus.address', window.location.origin);
    sessionStorage.setItem('agentbus.token', 'tok-before-077');
    window.history.replaceState(null, '', path);
    const s = keyService();
    const { container: c } = await render(<Cockpit />);
    await settle();
    expect(c.querySelectorAll('form.connect')).toHaveLength(1);
    expect(error(c)).toBe(said(SIGN_IN_ENDED));
    expect(c.querySelector('.connect-error code')?.textContent).toBe('agentbus open');
    expect(kept()).toBeNull();
    const asked = s.calls.length;
    await settle();
    expect(s.calls.length).toBe(asked);
    expect(asked).toBe(1);
  });
});
