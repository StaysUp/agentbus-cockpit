// @vitest-environment jsdom
// The Integrations view of the Secrets page, over the live source and a
// stand-in service that answers in the real one's shape and words (0.7.2).
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecretsPage } from '../components/SecretsPage';
import { goesElsewhere, hasIntegrations, hostsOf, Integration, readinessOf } from '../data/integrations';
import { LiveDataSource } from '../data/LiveDataSource';
import { click, flush, render, unmountAll } from './helpers';

// Fake values: no one's credential.
const GOOD = 'github_pat_FAKEgood00000000000000';
const BAD = 'github_pat_FAKEbad000000000000000';

const OPENAPI = {
  paths: {
    '/api/v0/integrations': { get: {}, post: {} },
    '/api/v0/integrations/{id}': { get: {}, delete: {} },
  },
  components: {
    schemas: {
      IntegrationView: { properties: { name: {}, remote: {}, secret_version: {} } },
      IntegrationRequest: { properties: { from: {}, with: {} } },
    },
  },
};

const PACKAGE = {
  package: 'github',
  kind: 'integration',
  version: 3,
  title: 'GitHub',
  inputs: {
    type: 'object',
    properties: {
      mcp_endpoint: { type: 'string', description: 'The server.', default: 'https://api.githubcopilot.com/mcp/' },
      repo: { type: 'string', description: 'The repository pull requests are opened in, as owner/repo.' },
    },
    required: ['repo'],
  },
  spec: { name: 'github' },
};

const UNREADABLE =
  "the integration's tools could not be read, so nothing was added: the integration's service could not be reached, or answered in a way AgentBus does not read";

interface Req {
  method: string;
  path: string;
  body?: Record<string, unknown>;
  headers: Record<string, string>;
}

function service(opts: { openapi?: unknown } = {}) {
  const s = {
    openapi: opts.openapi ?? OPENAPI,
    secret: null as null | { version: string; value: string; set_at: string },
    kept: null as null | Record<string, unknown>,
    log: [] as Req[],
    // Set: the next request to this "METHOD path" fails so. 0: no answer.
    fail: {} as Record<string, { status: number; error?: string; then?: () => void }>,
    n: 0,
    setAt: '2026-12-23T06:00:00Z',
  };
  const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const path = String(url).replace('http://stand-in', '');
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const headers = init.headers as Record<string, string>;
    s.log.push({ method, path, body, headers });
    const f = s.fail[`${method} ${path}`];
    if (f) {
      delete s.fail[`${method} ${path}`];
      f.then?.();
      if (f.status === 0) throw new TypeError('Failed to fetch');
      return json(f.status, { error: f.error });
    }
    switch (`${method} ${path.split('?')[0]}`) {
      case 'GET /api/v0/version':
        return json(200, { version: 'x' });
      case 'GET /api/v0/openapi.json':
        return json(200, s.openapi);
      case 'GET /api/v0/secrets':
        return json(200, { secrets: s.secret ? [{ name: 'integration/github', set: true, set_at: s.secret.set_at, version: s.secret.version }] : [] });
      case 'PUT /api/v0/secrets/integration/github': {
        const want = s.secret ? headers['If-Match'] === `"${s.secret.version}"` : headers['If-None-Match'] === '*';
        if (!want) return json(412, { error: 'the secret is not at the version named; GET /api/v0/secrets again' });
        s.secret = { version: `v${++s.n}`, value: body.value, set_at: s.setAt };
        if (s.kept) s.kept.secret_version = s.secret.version;
        return json(200, { name: 'integration/github', set: true, set_at: s.secret.set_at, version: s.secret.version });
      }
      case 'GET /api/v0/packages':
        return json(200, { packages: [{ kind: 'integration', package: 'github', title: 'GitHub', version: 3 }] });
      case 'GET /api/v0/packages/integration/github':
        return json(200, PACKAGE);
      case 'GET /api/v0/integrations':
        return json(200, { integrations: s.kept ? [s.kept] : [] });
      case 'POST /api/v0/integrations': {
        if (s.kept) return json(409, { error: 'an integration named github is kept; remove it first' });
        if (!s.secret) return json(409, { error: 'no secret integration/github is set' });
        if (s.secret.value !== GOOD) return json(502, { error: UNREADABLE });
        s.kept = record(s.secret.version, body.with.repo);
        return json(201, { ...s.kept, unlisted: ['get_job_logs'] });
      }
      case 'DELETE /api/v0/integrations/github':
        if (!s.kept) return json(404, { error: 'no such integration' });
        s.kept = s.secret = null;
        return json(204);
    }
    return json(404, { error: `no such API path: ${path}` });
  });
  return s;
}

const record = (version: string, repo: string) => ({
  name: 'github',
  title: 'GitHub',
  secret: 'integration/github',
  secret_version: version,
  mcp: {
    endpoint: 'https://api.githubcopilot.com/mcp/',
    tools: [
      { name: 'create_pull_request', kind: 'tool:send', inputs: { type: 'object' } },
      { name: 'get_commit', kind: 'tool:read', inputs: { type: 'object' } },
      { name: 'get_job_logs', kind: 'tool:read' },
    ],
    checks: {
      create_pull_request: [
        { args: '{owner}/{repo}', match: [repo] },
        { args: '{head}', match: ['agent/*'] },
        { args: '{base}', match: ['main'] },
      ],
    },
  },
  git: { endpoint: 'https://github.com', user: 'x-access-token' },
  remote: '/api/v0/integrations/github/git/',
  from: { package: 'github', version: 3 },
  added: '2026-12-23T07:00:00Z',
});

async function settle() {
  for (let i = 0; i < 4; i++) await flush();
}

async function page() {
  window.history.replaceState(null, '', '/secrets#integrations');
  const d = new LiveDataSource({ baseUrl: 'http://stand-in', token: 'key' });
  const api = { list: () => d.listSecrets(), put: d.putSecret.bind(d), remove: d.removeSecret.bind(d) };
  const { container } = await render(<SecretsPage api={api} integrations={d} onBack={() => undefined} />);
  await settle();
  return container;
}

async function type(c: HTMLElement, name: string, value: string) {
  const input = c.querySelector(`.int-dialog input[name="${name}"]`) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit(c: HTMLElement) {
  await click(c.querySelector('.int-add'));
  await settle();
}
async function add(c: HTMLElement, token: string, repo = 'staysup/agentbus') {
  await click(c.querySelector('.int-new'));
  await type(c, 'repo', repo);
  await type(c, 'token', token);
  await submit(c);
}
const card = (c: HTMLElement) => c.querySelector('[data-integration="github"]');
const outcome = (c: HTMLElement) => c.querySelector('.int-outcome')?.textContent ?? '';
const tokenField = (c: HTMLElement) => c.querySelector('.int-dialog input[name="token"]') as HTMLInputElement;
const writes = (s: ReturnType<typeof service>) => s.log.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path}`);

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('Integrations', () => {
  it('adds GitHub: the token to the secret store, then the integration, and shows what it offers', async () => {
    const s = service();
    const c = await page();
    expect(card(c)).toBeNull();
    await click(c.querySelector('.int-new'));
    expect(c.querySelector('.int-rights')?.textContent).toContain('Contents: read and write. Pull requests: read and write. Actions: read. Metadata: read.');
    expect(tokenField(c).type).toBe('password');
    await type(c, 'repo', 'staysup/agentbus');
    await type(c, 'token', GOOD);
    await submit(c);

    expect(writes(s)).toEqual(['PUT /api/v0/secrets/integration/github', 'POST /api/v0/integrations']);
    expect(s.log.find((r) => r.method === 'POST')?.body).toEqual({ from: { package: 'github' }, with: { repo: 'staysup/agentbus' } });
    expect(c.querySelector('.int-dialog')).toBeNull();
    expect(card(c)?.querySelector('.cs-status')?.textContent).toBe('ready');
    expect(card(c)?.querySelector('.int-git code')?.textContent).toBe('$AGENTBUS_URL/api/v0/integrations/github/git/staysup/agentbus.git');
    expect(card(c)?.textContent).toContain(
      "An agent can fetch from the git address and push to it with this token, and open pull requests from agent/* branches. What a push may change is decided at GitHub, by the token's rights and the repository's rulesets, so set those first. Your rules decide a fetch as github_git_read and a push as github_git_push."
    );
    expect(card(c)?.textContent).toContain('in staysup/agentbus, from agent/*, onto main');
    expect(card(c)?.querySelector('.int-missing')?.textContent).toBe('get_job_logs');
    // The token's own row, read again; nothing left to add.
    expect(c.querySelector('[data-secret="integration/github"] .cs-status')?.textContent).toBe('set');
    expect(c.querySelector('.int-new')).toBeNull();
    expect(document.body.innerHTML).not.toContain(GOOD);
  });

  it('a failed second step says the token is kept and GitHub is not added; the next try sends no token', async () => {
    const s = service();
    const c = await page();
    s.fail['POST /api/v0/integrations'] = { status: 409, error: 'the secret is not set, so nothing was added' };
    await add(c, GOOD);
    expect(outcome(c)).toContain('Token: kept. GitHub: not added.');
    expect(outcome(c)).toContain('so nothing was added');
    expect(tokenField(c).value).toBe('');
    expect(c.querySelector('.int-kept')).not.toBeNull();
    expect(document.body.innerHTML).not.toContain(GOOD);
    await submit(c);
    expect(writes(s)).toEqual(['PUT /api/v0/secrets/integration/github', 'POST /api/v0/integrations', 'POST /api/v0/integrations']);
    expect(card(c)).not.toBeNull();
  });

  it('a token GitHub refuses: nothing added, and another one replaces it by its version', async () => {
    const s = service();
    const c = await page();
    await add(c, BAD);
    expect(outcome(c)).toContain('Token: kept. GitHub: not added.');
    expect(outcome(c)).toContain(UNREADABLE);
    expect(outcome(c)).toContain('A token that is wrong, expired or short of a right can end this way too.');
    expect(document.body.innerHTML).not.toContain(BAD);
    await type(c, 'token', GOOD);
    await submit(c);
    expect(s.log.filter((r) => r.method === 'PUT')[1].headers['If-Match']).toBe('"v1"');
    expect(card(c)?.querySelector('.cs-status')?.textContent).toBe('ready');
  });

  it('a token the secret store refuses: the integration is not asked for', async () => {
    const s = service();
    const c = await page();
    s.fail['PUT /api/v0/secrets/integration/github'] = { status: 400, error: 'the value must be one line' };
    await add(c, 'a b');
    expect(outcome(c)).toContain('Token: not kept. GitHub: not added.');
    expect(outcome(c)).toContain('the value must be one line');
    expect(writes(s)).toEqual(['PUT /api/v0/secrets/integration/github']);
  });

  it.each([
    [400, 'the value must be one line'],
    [412, 'the secret is not at the version named; GET /api/v0/secrets again'],
  ])('a new token refused (%i) over a kept one: it says the typed one is not kept and another is', async (status, error) => {
    const s = service();
    s.secret = { version: 'v1', value: GOOD, set_at: '2026-12-23T06:00:00Z' };
    const c = await page();
    s.fail['PUT /api/v0/secrets/integration/github'] = { status, error };
    await add(c, BAD);
    expect(outcome(c)).toContain('The token you typed: not kept. Another one, set before or elsewhere, still is');
    expect(outcome(c)).not.toContain('Token: kept');
    expect(outcome(c)).toContain(error);
    expect(writes(s)).toEqual(['PUT /api/v0/secrets/integration/github']);
  });

  it('is not a form a browser saves a password from, and Enter adds', async () => {
    const s = service();
    const c = await page();
    await click(c.querySelector('.int-new'));
    expect(tokenField(c).closest('form')).toBeNull();
    await type(c, 'repo', 'staysup/agentbus');
    await type(c, 'token', GOOD);
    await act(async () => {
      tokenField(c).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await settle();
    expect(card(c)).not.toBeNull();
    expect(s.log.filter((r) => JSON.stringify(r).includes(GOOD)).map((r) => [r.method, r.path, r.body])).toEqual([
      ['PUT', '/api/v0/secrets/integration/github', { value: GOOD }],
    ]);
  });

  it('no answer to the token: it says it does not know, then the next try uses the version now kept', async () => {
    const s = service();
    const c = await page();
    s.fail['PUT /api/v0/secrets/integration/github'] = { status: 0 };
    s.secret = { version: 'v9', value: BAD, set_at: '2026-12-23T06:00:00Z' };
    await add(c, GOOD);
    expect(outcome(c)).toContain('Token: not known. Type it again, so Add uses that one. GitHub: not added.');
    await type(c, 'token', GOOD);
    await submit(c);
    expect(s.log.filter((r) => r.method === 'PUT')[1].headers['If-Match']).toBe('"v9"');
    expect(card(c)).not.toBeNull();
  });

  it('never says kept or not kept of a typed token it cannot know about', async () => {
    const s = service();
    s.secret = { version: 'v1', value: GOOD, set_at: '2026-12-23T06:00:00Z' };
    const c = await page();
    // The list read before sending fails: the typed one was not sent.
    s.fail['GET /api/v0/integrations'] = { status: 500, error: 'the list failed' };
    await add(c, BAD);
    expect(outcome(c)).toContain('The token you typed: not kept. Another one');
    expect(outcome(c)).toContain('Nothing was sent: the list failed');
    expect(writes(s)).toEqual([]);
    // A 500 to the token.
    s.fail['PUT /api/v0/secrets/integration/github'] = { status: 500, error: 'the change could not be undone' };
    await type(c, 'token', BAD);
    await submit(c);
    expect(outcome(c)).toContain('Token: not known. Type it again');
    // Kept, then replaced elsewhere before the add was refused.
    s.fail['POST /api/v0/integrations'] = {
      status: 409,
      error: 'nothing was added',
      then: () => (s.secret = { version: 'v77', value: BAD, set_at: '2026-12-23T06:00:00Z' }),
    };
    await type(c, 'token', GOOD);
    await submit(c);
    expect(outcome(c)).toContain('The token you typed: not kept. Another one');
    // Kept, then the secrets cannot be read.
    s.fail['POST /api/v0/integrations'] = {
      status: 409,
      error: 'nothing was added',
      then: () => (s.fail['GET /api/v0/secrets'] = { status: 500, error: 'x' }),
    };
    await type(c, 'token', GOOD);
    await submit(c);
    expect(outcome(c)).toContain('Token: not known. Type it again');
  });

  it('no answer to the add: never "not added"; it reads the list again and shows what is there', async () => {
    const s = service();
    const c = await page();
    // Not there yet, and the service is still adding it.
    s.fail['POST /api/v0/integrations'] = { status: 0 };
    await add(c, GOOD);
    expect(outcome(c)).toContain('Token: kept. GitHub: not known.');
    expect(outcome(c)).toContain('does not have it yet, and it may still be added');
    expect(outcome(c)).not.toContain('not added');
    // The list cannot be read either.
    s.fail['POST /api/v0/integrations'] = { status: 0, then: () => (s.fail['GET /api/v0/integrations'] = { status: 500, error: 'x' }) };
    await submit(c);
    expect(outcome(c)).toContain('GitHub: not known.');
    expect(outcome(c)).toContain('The list could not be read again.');
    // It was added: shown as such.
    s.fail['POST /api/v0/integrations'] = { status: 0, then: () => (s.kept = record(s.secret!.version, 'staysup/agentbus')) };
    await submit(c);
    expect(c.querySelector('.int-dialog')).toBeNull();
    expect(card(c)).not.toBeNull();
  });

  it('one added elsewhere meanwhile keeps its token', async () => {
    const s = service();
    const c = await page();
    await click(c.querySelector('.int-new'));
    s.secret = { version: 'v5', value: GOOD, set_at: '2026-12-23T06:00:00Z' };
    s.kept = record('v5', 'staysup/agentbus');
    await type(c, 'repo', 'staysup/other');
    await type(c, 'token', BAD);
    await submit(c);
    expect(outcome(c)).toContain('GitHub: already added.');
    expect(writes(s)).toEqual([]);
  });

  it('takes a repository only as owner/repo or owner/*', async () => {
    service();
    const c = await page();
    await click(c.querySelector('.int-new'));
    await type(c, 'token', GOOD);
    const go = () => (c.querySelector('.int-add') as HTMLButtonElement).disabled;
    for (const [repo, held] of [['https://github.com/a/b', true], ['a/b.git', true], ['a', true], ['a/b.js', false], ['a/*', false]] as const) {
      await type(c, 'repo', repo);
      expect([repo, go()]).toEqual([repo, held]);
    }
  });

  it('removes one after asking once, saying what goes and what stays', async () => {
    const s = service();
    s.secret = { version: 'v1', value: GOOD, set_at: '2026-12-23T06:00:00Z' };
    s.kept = record('v1', 'staysup/agentbus');
    const c = await page();
    await click(c.querySelector('.int-remove'));
    const ask = document.querySelector('.int-remove-ask')!;
    expect(ask.textContent).toContain('AgentBus also removes the token it keeps. Everything at');
    expect(ask.textContent).toContain('Everything at GitHub stays, the token too');
    expect(writes(s)).toEqual([]);
    s.fail['DELETE /api/v0/integrations/github'] = { status: 500, error: 'the change could not be saved' };
    await click(ask.querySelector('.confirm-go'));
    await settle();
    expect(ask.textContent).toContain('the change could not be saved');
    expect(card(c)).not.toBeNull();
    await click(ask.querySelector('.confirm-go'));
    await settle();
    expect(document.querySelector('.int-remove-ask')).toBeNull();
    expect(card(c)).toBeNull();
    expect(c.querySelector('[data-secret="integration/github"] .cs-status')?.textContent).toBe('not set');
  });

  it('says ready only for the token it was added with, else not checked yet', async () => {
    const s = service();
    s.secret = { version: 'v1', value: GOOD, set_at: '2026-12-23T06:00:00Z' };
    s.kept = record('v1', 'staysup/agentbus');
    const c = await page();
    const state = () => card(c)?.querySelector('.cs-status')?.textContent;
    expect(state()).toBe('ready');
    // Replaced from its row, after the integration was added.
    s.setAt = '2026-12-23T08:00:00Z';
    await click(c.querySelector('[data-secret="integration/github"] .key-replace'));
    const input = c.querySelector('.secret-row input[type="password"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, BAD);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(c.querySelector('.key-save'));
    await settle();
    expect(s.kept.secret_version).toBe(s.secret.version);
    expect(state()).toBe('not checked yet');
    expect(card(c)?.querySelector('.form-warn')?.textContent).toContain('checked only when the integration is added');

    const i = s.kept as unknown as Integration;
    const set = { name: 'integration/github', set: true, version: i.secret_version, set_at: '2026-12-23T06:00:00Z' };
    expect(readinessOf(i, set).state).toBe('ready');
    expect(readinessOf({ ...i, mcp: undefined }, set).state).toBe('not checked yet');
    expect(readinessOf(i, undefined).state).toBe('no token');
    expect(readinessOf(i, { ...set, version: 'other' }).state).toBe('token changed');
  });

  it.each([
    ['without push', {}],
    ['with push, from an earlier service', { push: ['refs/heads/agent/*'] }],
  ])('a git form %s: the same note, and no branch list', async (_name, extra) => {
    const s = service();
    s.secret = { version: 'v1', value: GOOD, set_at: '2026-12-23T06:00:00Z' };
    const kept = record('v1', 'staysup/agentbus');
    // No tools, so no pull requests; at another host.
    s.kept = { ...kept, title: 'Forge', from: undefined, mcp: undefined, git: { ...kept.git, ...extra } };
    const c = await page();
    expect(card(c)?.querySelector('.int-git code')?.textContent).toBe('$AGENTBUS_URL/api/v0/integrations/github/git/<owner>/<repo>.git');
    const note = card(c)?.querySelector('.nd-note')?.textContent;
    expect(note).toBe(
      "An agent can fetch from the git address and push to it with this token. What a push may change is decided at Forge, by the token's rights and the repository's rulesets, so set those first. Your rules decide a fetch as github_git_read and a push as github_git_push."
    );
  });

  it('an older service shows the secrets as before, and is asked for no integration', async () => {
    const old = { paths: { '/api/v0/integrations': { get: {}, post: {} } }, components: { schemas: {} } };
    expect(hasIntegrations(old)).toBe(false);
    expect(hasIntegrations({ paths: {} })).toBe(false);
    const s = service({ openapi: old });
    const c = await page();
    expect(c.querySelector('[data-secret="integration/github"]')).not.toBeNull();
    expect(c.querySelector('.int-new')).toBeNull();
    expect(c.querySelector('.pg-ctl-h')).toBeNull();
    expect(c.textContent).not.toContain('An integration is another service');
    expect(s.log.some((r) => /integrations|packages/.test(r.path))).toBe(false);
  });
});

// 0.7.3: saving the token adds the integration, in one step, with no
// repository field; the reply says whether it is ready and why not.
describe('Integrations, the simple model (0.7.3)', () => {
  const SIMPLE = { ...OPENAPI, components: { schemas: { ...OPENAPI.components.schemas, SecretSaved: { properties: { name: {}, integration: {} } } } } };
  const REFUSED = 'GitHub refused the token (401). Save another.';
  function simple() {
    const s = service({ openapi: SIMPLE });
    const listed = () => ({
      integrations: s.kept ? [{ ...s.kept, ready: s.secret?.value === GOOD, ...(s.secret?.value === GOOD ? {} : { why: REFUSED }) }] : [],
      packages: s.kept ? [] : [{ package: 'github', version: 3, title: 'GitHub', summary: 'GitHub.', secret: 'integration/github', secret_set: !!s.secret, ...(s.secret ? { ready: false, why: REFUSED } : { ready: false }) }],
    });
    const slow = { wait: null as null | Promise<void> };
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const path = String(url).replace('http://stand-in', '');
      const method = init.method ?? 'GET';
      if (method === 'GET' && path === '/api/v0/integrations') {
        s.log.push({ method, path, headers: {} });
        return new Response(JSON.stringify(listed()), { status: 200 });
      }
      if (method === 'PUT' && path === '/api/v0/secrets/integration/github') {
        if (slow.wait) await slow.wait;
        const res = await real(url, init);
        const st = await res.json();
        const ok = s.secret?.value === GOOD;
        if (ok && !s.kept) s.kept = record(s.secret!.version, '');
        // Kept whatever it says: 200, with why.
        return new Response(JSON.stringify({ ...st, integration: { name: 'github', title: 'GitHub', added: ok, ready: ok, ...(ok ? {} : { why: REFUSED }) } }), { status: 200 });
      }
      return real(url, init);
    });
    return { s, slow };
  }

  it('one step: the token is saved, and that adds it; no repository field and no second call', async () => {
    const { s } = simple();
    const c = await page();
    await click(c.querySelector('.int-new'));
    expect(c.querySelector('.int-dialog input[name="repo"]')).toBeNull();
    await type(c, 'token', GOOD);
    await submit(c);
    expect(writes(s)).toEqual(['PUT /api/v0/secrets/integration/github']);
    expect(c.querySelector('.int-dialog')).toBeNull();
    expect(card(c)?.querySelector('.cs-status')?.textContent).toBe('ready');
  });

  it('says checking while the service is asked, then not ready and why, with the token kept; Try again needs no token', async () => {
    const { s, slow } = simple();
    let go!: () => void;
    slow.wait = new Promise((r) => (go = r));
    const c = await page();
    await click(c.querySelector('.int-new'));
    await type(c, 'token', BAD);
    await click(c.querySelector('.int-add'));
    expect(c.querySelector('.int-checking')?.textContent).toContain('This can take up to 35 seconds');
    expect((c.querySelector('.int-add') as HTMLButtonElement).textContent).toBe('Checking…');
    await act(async () => go());
    await settle();
    expect(outcome(c)).toBe(`GitHub: not ready. The token is kept.${REFUSED}`);
    expect(tokenField(c).value).toBe('');
    // A kept token can be tried again, as POST /integrations from the package.
    expect((c.querySelector('.int-add') as HTMLButtonElement).textContent).toBe('Try again');
    await submit(c);
    const post = s.log.filter((r) => r.method === 'POST');
    expect(post.map((r) => [r.path, r.body])).toEqual([['/api/v0/integrations', { from: { package: 'github' }, with: {} }]]);
  });

  it("shows an added one's readiness in the service's own words", async () => {
    const { s } = simple();
    s.secret = { version: 'v9', value: BAD, set_at: s.setAt };
    // 0.7.3's record has no pull-request checks.
    s.kept = { ...record('v9', ''), mcp: { ...record('v9', '').mcp, checks: undefined } } as never;
    const c = await page();
    expect(card(c)?.querySelector('.cs-status')?.textContent).toBe('not ready');
    expect(card(c)?.textContent).toContain(REFUSED);
    expect(card(c)?.textContent).not.toMatch(/Pull requests\s*in /);
  });
});

// A token for an integration kept at an address that is not its package's own
// (409): the person is asked once, with the hosts the list gives.
describe('A token for an integration kept at another address', () => {
  const SIMPLE = { ...OPENAPI, components: { schemas: { ...OPENAPI.components.schemas, SecretSaved: { properties: { name: {}, integration: {} } } } } };
  // The service's words, with a host the list does not have: none is read
  // from here.
  const WORDS =
    "the integration github is kept at an address that is not its package's own: this secret would go to words.example.com. Nothing was kept or sent. If you know the address, send hosts with it; if not, remove the integration (DELETE /api/v0/integrations/github)";
  const AT = ['mcp.example.com:8443', 'git.example.com'];
  const VALUE = 'github_pat_another00000000000';
  function elsewhere(o: { status?: number; words?: string; endpoints?: boolean; stays?: boolean } = {}) {
    const s = service({ openapi: SIMPLE });
    s.secret = { version: 'v1', value: GOOD, set_at: s.setAt };
    const at = record('v1', '');
    const kept = { ...at, ready: true, mcp: { ...at.mcp, endpoint: `https://${AT[0]}/mcp/` }, git: { ...at.git, endpoint: `https://${AT[1]}` } };
    const listed = o.endpoints === false ? { ...kept, mcp: undefined, git: undefined } : kept;
    const puts: Record<string, unknown>[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const path = String(url).replace('http://stand-in', '');
      if ((init.method ?? 'GET') === 'GET' && path === '/api/v0/integrations') return new Response(JSON.stringify({ integrations: [listed], packages: [] }), { status: 200 });
      if (init.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        puts.push(body);
        if (o.stays || !body.hosts) return new Response(JSON.stringify({ error: o.words ?? WORDS }), { status: o.status ?? 409 });
        const res = await real(url, init);
        return new Response(JSON.stringify({ ...(await res.json()), integration: { name: 'github', title: 'GitHub', added: false, ready: true, hosts: AT } }), { status: 200 });
      }
      return real(url, init);
    });
    return { s, puts };
  }
  const tokenRow = (c: HTMLElement) => c.querySelector('[data-secret="integration/github"]')!;
  async function replace(c: HTMLElement) {
    await click(tokenRow(c).querySelector('.key-replace'));
    const input = tokenRow(c).querySelector('input') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, VALUE);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(tokenRow(c).querySelector('.key-save'));
    await settle();
  }
  const ask = (c: HTMLElement) => c.querySelector('.int-hosts-ask');

  it("asks once with the service's words and the listed hosts; yes saves again with those hosts and says where it goes", async () => {
    const { puts } = elsewhere();
    const c = await page();
    await replace(c);
    expect(ask(c)?.textContent).toContain(WORDS);
    expect([...ask(c)!.querySelectorAll('.int-hosts code')].map((x) => x.textContent)).toEqual(AT);
    expect(puts).toEqual([{ value: VALUE }]);
    await click(ask(c)!.querySelector('.confirm-go'));
    await settle();
    expect(puts).toEqual([{ value: VALUE }, { value: VALUE, hosts: AT }]);
    expect(ask(c)).toBeNull();
    expect(c.querySelector('.int-went')?.textContent).toBe(`The GitHub token goes to ${AT.join(', ')}.`);
    expect(tokenRow(c).querySelector('.cs-why')).toBeNull();
  });

  it('no closes it, with nothing more sent and no error', async () => {
    const { puts } = elsewhere();
    const c = await page();
    await replace(c);
    await click(ask(c)!.querySelector('.dlg-cancel'));
    await settle();
    expect(puts).toEqual([{ value: VALUE }]);
    expect(ask(c)).toBeNull();
    expect(tokenRow(c).querySelector('input')).toBeNull();
    expect(tokenRow(c).querySelector('.cs-why')).toBeNull();
    expect(c.querySelector('.int-went')).toBeNull();
    expect(document.documentElement.outerHTML).not.toContain(VALUE);
  });

  it('leaving the page is a no', async () => {
    const { puts } = elsewhere();
    await replace(await page());
    unmountAll();
    await settle();
    expect(puts).toHaveLength(1);
  });

  it.each([
    ['a list with no hosts', { endpoints: false }, WORDS],
    ['another 409', { words: 'something else is in the way' }, 'something else is in the way'],
    ['the same words with another status', { status: 400 }, WORDS],
  ])('%s: the error, and no question', async (_name, o, words) => {
    const { puts } = elsewhere(o);
    const c = await page();
    await replace(c);
    expect(ask(c)).toBeNull();
    expect(tokenRow(c).querySelector('.cs-why')?.textContent).toBe(words);
    expect(puts).toEqual([{ value: VALUE }]);
  });

  it('a second refusal after the yes is shown, not asked again', async () => {
    const { puts } = elsewhere({ stays: true });
    const c = await page();
    await replace(c);
    await click(ask(c)!.querySelector('.confirm-go'));
    await settle();
    expect(puts).toHaveLength(2);
    expect(ask(c)).toBeNull();
    expect(tokenRow(c).querySelector('.cs-why')?.textContent).toBe(WORDS);
  });

  it("+ New follows it too, when the integration was added elsewhere meanwhile: no check runs while it asks", async () => {
    const { puts } = elsewhere();
    const later = globalThis.fetch;
    let there = false;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      if (!there && (init.method ?? 'GET') === 'GET' && String(url).endsWith('/api/v0/integrations'))
        return new Response(JSON.stringify({ integrations: [], packages: [{ package: 'github', version: 3, title: 'GitHub', secret: 'integration/github', secret_set: false, ready: false }] }), { status: 200 });
      return later(url, init);
    });
    const c = await page();
    await click(c.querySelector('.int-new'));
    await type(c, 'token', VALUE);
    there = true;
    await submit(c);
    expect(ask(c)).not.toBeNull();
    expect(c.querySelector('.int-checking')).toBeNull();
    await click(ask(c)!.querySelector('.confirm-go'));
    await settle();
    expect(puts.map((p) => p.hosts)).toEqual([undefined, AT]);
    expect(c.querySelector('.int-dialog')).toBeNull();
    expect(c.querySelector('.int-went')?.textContent).toContain(AT[0]);
  });

  it('reads hosts as the addresses write them, each once', () => {
    const i = (mcp?: string, http?: string, git?: string) => ({ mcp: mcp && { endpoint: mcp }, http: http && { endpoint: http }, git: git && { endpoint: git } }) as unknown as Integration;
    expect(hostsOf(i('https://a.example.com:443/mcp', 'http://127.0.0.1:9/x', 'https://a.example.com:443'))).toEqual(['a.example.com:443', '127.0.0.1:9']);
    expect(hostsOf(i('http://[::1]:8080/mcp'))).toEqual(['[::1]:8080']);
    expect(hostsOf(i(undefined, 'not an address'))).toEqual([]);
    expect(goesElsewhere(new Error(WORDS))).toBe(false);
  });
});
