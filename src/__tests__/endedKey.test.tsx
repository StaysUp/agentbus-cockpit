// @vitest-environment jsdom
// A key that stops working while a tab is open: revoked (401), made before
// 0.7.3 (a policy 403 on every request), or refused by its policy a read the
// cockpit needs. Each ends in the connect screen, once, with the right words,
// and nothing more is asked until the person signs in again. Any other 403 is
// retried as before. The 401 paths one by one are in revokedKey.test.tsx.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Cockpit } from '../Cockpit';
import { createAuthSession, isUnauthorized, KEY_REVOKED, keyRefused } from '../data/connection';
import { TurnsClient } from '../data/jobs';
import { LiveDataSource } from '../data/LiveDataSource';
import { click, flushTurns, render, unmountAll } from './helpers';

const ADDR = 'http://127.0.0.1:8787';
const OLD = 'tok-old';
const FRESH = 'tok-fresh';
const DENIED = 'a valid bearer token is required';
// 0.7.3's refusals: words, and the line that refused with its key (rule).
// A key whose lines cannot be read is refused everything.
const NO_POLICY = (action: string) => `The key mine may not ${action}: key_00000000000000dd holds no policy that can be read.`;
const FORBID = (action: string) => `The key mine may not ${action}: key_00000000000000dd forbids it.`;
const RULES: Record<string, string> = {};
const ruleFor = (words: string) => RULES[words] ?? (/holds no policy/.test(words) ? 'key_00000000000000dd holds no policy that can be read' : /forbids it/.test(words) ? 'key_00000000000000dd forbid read' : undefined);
const shown = (words: string) => words.replace(/`/g, '');

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const refused = (status: number, words: string) => json({ error: words, ...(status === 403 && ruleFor(words) ? { rule: ruleFor(words) } : {}) }, status);

type Answer = (path: string, method: string, token: string) => Response | undefined;
const ROOT = { id: 'key_00000000000000aa', name: 'mine', created: '2026-12-22T08:00:00Z', last_used: '2026-12-23T09:00:00Z', policy: { allow: [{ action: 'read' }] }, version: 1, inherits: [] };
const OPENAPI = {
  paths: { '/api/v0/keys': { get: {}, post: {} }, '/api/v0/keys/me': { get: {} }, '/api/v0/keys/{id}': { patch: {}, delete: {} }, '/api/v0/keys/{id}/made': { get: {} } },
  components: { schemas: {} as Record<string, unknown> },
};

// A service with a stream that can be dropped. on answers before it does.
function service() {
  const s = {
    on: (() => undefined) as Answer,
    calls: [] as { path: string; token: string }[],
    streams: [] as ReadableStreamDefaultController<Uint8Array>[],
    drop() {
      for (const c of s.streams.splice(0)) {
        try {
          c.close();
        } catch {
          // Closed already.
        }
      }
    },
    count: (path: string, token?: string) => s.calls.filter((c) => c.path === path && (!token || c.token === token)).length,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input).pathname;
      const token = (new Headers(init?.headers).get('Authorization') ?? '').replace('Bearer ', '');
      s.calls.push({ path, token });
      const own = s.on(path, init?.method ?? 'GET', token);
      if (own) return own;
      if (path === '/api/v0/sessions') return json({ store: 'st', seq: 1, sessions: [] });
      if (path === '/api/v0/turns') return json({ store: 'st', seq: 1, turns: [], next_before: null });
      if (path === '/api/v0/ons') return json({ ons: [] });
      if (path === '/api/v0/openapi.json') return json(OPENAPI);
      if (path === '/api/v0/version') return json({ version: 'dev' });
      if (path === '/api/v0/secrets') return json({ secrets: [] });
      if (path === '/api/v0/keys') return json({ keys: [ROOT] });
      if (path === '/api/v0/keys/me') return json(ROOT);
      if (path === `/api/v0/keys/${ROOT.id}/made`) return json({ ends: { keys: [], agents: [], ons: [] }, goes_on: { turns: [], ons: [] } });
      if (path === '/api/v0/events') {
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            s.streams.push(c);
            init?.signal?.addEventListener('abort', () => {
              try {
                c.error(new DOMException('aborted', 'AbortError'));
              } catch {
                // Closed already.
              }
            });
          },
        });
        return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
      return json({ error: 'not found' }, 404);
    })
  );
  return s;
}

async function signIn(c: HTMLElement, token: string) {
  const input = c.querySelector('input[name="token"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, token);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    c.querySelector('form.connect')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  for (let i = 0; i < 6; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
}

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

describe('a key that stops working in an open tab', () => {
  // The upgrade: the service restarts, the stream drops, and from then on
  // every request with the old key is refused.
  const cases: [string, Answer, string][] = [
    ['a 401 on every request', (_p, _m, t) => (t === OLD ? refused(401, DENIED) : undefined), KEY_REVOKED],
    ['a key made before 0.7.3', (p, _m, t) => (t === OLD ? refused(403, NO_POLICY(p.split('/').pop()!)) : undefined), ''],
    ['a policy that refuses only the stream', (p, _m, t) => (t === OLD && p === '/api/v0/events' ? refused(403, FORBID('streamEvents')) : undefined), keyRefused(FORBID('streamEvents'))],
  ];
  it.each(cases)('%s stops every read and the stream, once, says why, and signing in again starts them', async (_name, on, words) => {
    vi.useFakeTimers();
    const s = service();
    const { container: c } = await render(<Cockpit />);
    await signIn(c, OLD);
    expect(c.querySelector('form.connect')).toBeNull();
    expect(s.count('/api/v0/events', OLD)).toBe(1);

    s.on = on;
    s.drop();
    await pass(3000);
    expect(c.querySelectorAll('form.connect')).toHaveLength(1);
    expect(c.querySelectorAll('.connect-error')).toHaveLength(1);
    const said = c.querySelector('.connect-error')!.textContent!;
    if (words) expect(said).toBe(shown(words));
    else expect(said).toMatch(/^AgentBus refused this key: The key mine may not \S+: key_00000000000000dd holds no policy that can be read\. Run agentbus open for a new sign-in link\.$/);
    expect(c.querySelector('.connect-error code')?.textContent).toBe('agentbus open');
    expect(c.textContent).not.toContain('reconnecting');
    expect(sessionStorage.getItem('agentbus.token')).toBeNull();

    const asked = s.calls.length;
    await pass(300_000);
    expect(s.calls.length).toBe(asked);
    expect(c.querySelector('.connect-error')!.textContent).toBe(said);

    await signIn(c, FRESH);
    expect(c.querySelector('form.connect')).toBeNull();
    expect(c.querySelector('.connect-error')).toBeNull();
    expect(s.count('/api/v0/events', FRESH)).toBe(1);
    const turns = s.count('/api/v0/turns', FRESH);
    await pass(5000);
    expect(s.count('/api/v0/turns', FRESH)).toBeGreaterThan(turns);
  });

  it('any other 403 on the stream keeps retrying and stays signed in', async () => {
    vi.useFakeTimers();
    const s = service();
    const { container: c } = await render(<Cockpit />);
    await signIn(c, OLD);
    s.on = (p) => (p === '/api/v0/events' ? refused(403, 'forbidden origin') : undefined);
    s.drop();
    await pass(5000);
    const tries = s.count('/api/v0/events');
    expect(tries).toBeGreaterThan(2);
    expect(c.querySelector('form.connect')).toBeNull();
    s.on = () => undefined;
    await pass(20_000);
    expect(s.count('/api/v0/events')).toBeGreaterThan(tries);
    expect(s.streams).toHaveLength(1);
    expect(sessionStorage.getItem('agentbus.token')).toBe(OLD);
  });

  it('a policy that refuses one action is shown on its own page, and the person stays signed in', async () => {
    const s = service();
    const rule = 'the policy refuses listKeys: key_00000000000000dd forbid permissions';
    s.on = (p) => (p === '/api/v0/keys' ? refused(403, rule) : undefined);
    sessionStorage.setItem('agentbus.mode', 'live');
    sessionStorage.setItem('agentbus.address', ADDR);
    sessionStorage.setItem('agentbus.token', OLD);
    window.history.replaceState(null, '', '/secrets#keys');
    const { container: c } = await render(<Cockpit />);
    await flushTurns();
    expect(c.querySelector('.pg-main .form-error')?.textContent).toContain(rule);
    expect(c.querySelector('form.connect')).toBeNull();
    expect(sessionStorage.getItem('agentbus.token')).toBe(OLD);
  });

  it("revoking this cockpit's own key ends in the connect screen, with no Read again", async () => {
    const s = service();
    let gone = false;
    s.on = (p, m) => {
      if (gone) return refused(401, DENIED);
      if (m !== 'DELETE' || p !== `/api/v0/keys/${ROOT.id}`) return undefined;
      gone = true;
      return new Response(null, { status: 204 });
    };
    sessionStorage.setItem('agentbus.mode', 'live');
    sessionStorage.setItem('agentbus.address', ADDR);
    sessionStorage.setItem('agentbus.token', OLD);
    window.history.replaceState(null, '', '/secrets#keys');
    const { container: c } = await render(<Cockpit />);
    await flushTurns();
    await click(c.querySelector(`[data-key="${ROOT.id}"] .key-revoke`));
    expect(c.querySelector('.confirm-warn')?.textContent).toContain('This cockpit is signed in with this key.');
    // Watched all the way: once the connect screen is up, the view is gone.
    let readAgain = false;
    const watch = new MutationObserver(() => (readAgain ||= !!c.textContent?.includes('Read again')));
    watch.observe(c, { childList: true, subtree: true, characterData: true });
    await click(c.querySelector('.confirm-go'));
    await flushTurns();
    watch.disconnect();
    expect(readAgain).toBe(false);
    expect(c.querySelectorAll('form.connect')).toHaveLength(1);
    expect(c.querySelector('.connect-error')?.textContent).toBe(shown(KEY_REVOKED));
    expect(sessionStorage.getItem('agentbus.token')).toBeNull();
    const asked = s.calls.length;
    await flushTurns();
    expect(s.calls.length).toBe(asked);
  });
});

// The integrations and archive calls (0.7.2) end the sign-in like any other.
const WITH_BOTH = {
  paths: { ...OPENAPI.paths, '/api/v0/integrations': { get: {}, post: {} }, '/api/v0/integrations/{id}': { delete: {} } },
  components: {
    schemas: {
      ...OPENAPI.components.schemas,
      IntegrationView: { properties: { remote: {}, secret_version: {} } },
      IntegrationRequest: { properties: { from: {}, with: {} } },
      EventFields: { properties: { kind: { anyOf: [{ enum: ['files.removed'] }] } } },
    },
  },
};
describe('integrations and archiving', () => {
  const calls: [string, string, (d: LiveDataSource) => Promise<unknown>][] = [
    ['listing integrations', '/api/v0/integrations', async (d) => (await d.integrations())!.list()],
    ['reading their packages', '/api/v0/packages', async (d) => (await d.integrations())!.packages()],
    ['adding one', '/api/v0/integrations', async (d) => (await d.integrations())!.add('github', {})],
    ['removing one', '/api/v0/integrations/github', async (d) => (await d.integrations())!.remove('github')],
    ['archiving', '/api/v0/sessions/one', (d) => d.archiveSession('one', true)],
    ['reading an archive', '/api/v0/sessions/one/events', (d) => d.getArchiveEvents('one')],
  ];
  it.each(calls)('%s ends the sign-in on a 401 or a key with no policy, and not on a policy that refuses only it', async (_name, path, call) => {
    for (const [status, words, ends] of [
      [401, DENIED, true],
      [403, NO_POLICY('x'), true],
      [403, FORBID('x'), false],
    ] as const) {
      const s = service();
      s.on = (p) => (p === '/api/v0/openapi.json' ? json(WITH_BOTH) : p === path ? refused(status, words) : undefined);
      const ended = vi.fn();
      const data = new LiveDataSource({ baseUrl: ADDR, token: OLD, auth: createAuthSession(ended) });
      await expect(call(data)).rejects.toThrow(words);
      expect(ended).toHaveBeenCalledTimes(ends ? 1 : 0);
      const asked = s.calls.length;
      await data.listSecrets().catch(() => undefined);
      expect(s.calls.length).toBe(ends ? asked : asked + 1);
    }
  });

  it('a policy that refuses the integrations shows its rule on that view only, beside Models and API keys', async () => {
    const s = service();
    s.on = (p) => (p === '/api/v0/openapi.json' ? json(WITH_BOTH) : p === '/api/v0/packages' ? json({ packages: [] }) : p === '/api/v0/integrations' ? refused(403, FORBID('listIntegrations')) : undefined);
    sessionStorage.setItem('agentbus.mode', 'live');
    sessionStorage.setItem('agentbus.address', ADDR);
    sessionStorage.setItem('agentbus.token', OLD);
    window.history.replaceState(null, '', '/secrets#integrations');
    const { container: c } = await render(<Cockpit />);
    await flushTurns();
    expect([...c.querySelectorAll('[data-part]')].map((x) => x.textContent)).toEqual(['Models', 'Integrations', 'API keys']);
    expect(c.querySelector('.pg-main')?.textContent).toContain(FORBID('listIntegrations'));
    for (const part of ['keys', 'models']) {
      await click(c.querySelector(`[data-part="${part}"]`));
      await flushTurns();
      expect(c.querySelector('.pg-main')?.textContent).not.toContain('may not listIntegrations');
    }
    expect(c.querySelector('form.connect')).toBeNull();
    s.on = () => refused(401, DENIED);
    await click(c.querySelector('[data-part="integrations"]'));
    await flushTurns();
    expect(c.querySelectorAll('form.connect')).toHaveLength(1);
    expect(c.querySelector('.connect-error')?.textContent).toBe(shown(KEY_REVOKED));
  });
});

describe('one sign-in shared by the data source and the turn queue', () => {
  it('ends once, with the first refusal, and every request after it is stopped unsent', async () => {
    const s = service();
    s.on = (p) => refused(403, NO_POLICY(p.split('/').pop()!));
    const ended = vi.fn();
    const auth = createAuthSession(ended);
    const data = new LiveDataSource({ baseUrl: ADDR, token: OLD, auth });
    const queue = new TurnsClient(ADDR, OLD, auth);
    const got = await Promise.all([queue.listTurns(), data.listSecrets(), data.revokeApiKey(ROOT.id)].map((p) => p.then(() => null, (e: unknown) => e)));
    expect(got.every(isUnauthorized)).toBe(true);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(ended.mock.calls[0][0]).toContain('holds no policy');
    const asked = s.calls.length;
    const later = await Promise.all([queue.listOns(), data.revokeApiKey(ROOT.id), data.listApiKeys(), data.getSessions()].map((p) => p.then(() => null, (e: unknown) => e)));
    expect(later.every(isUnauthorized)).toBe(true);
    expect(s.calls.length).toBe(asked);
    expect(ended).toHaveBeenCalledTimes(1);
  });
});
