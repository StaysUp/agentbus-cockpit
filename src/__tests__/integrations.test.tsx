// @vitest-environment jsdom
// The Packages and Integrations pages, and an agent's status, in the whole cockpit over a stand-in service that answers in the
// real one's shape and words (0.7.3).
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Cockpit } from '../Cockpit';
import { hasIntegrations } from '../data/integrations';
import { click, flushTurns, render, unmountAll } from './helpers';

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
      IntegrationView: { properties: { name: {}, ready: {}, why: {} } },
      IntegrationRequest: { properties: { from: {} } },
      PackageFacts: { properties: { package: {}, needs: {} } },
    },
  },
};
const HOW = 'Make a fine-grained personal access token on GitHub. <b>Bold</b> stays text.';
const URL_ = 'https://github.com/settings/personal-access-tokens/new';
const NOT_SET = `no secret integration/github is set; the person sets it with PUT /api/v0/secrets/integration/github. ${HOW}`;
const REFUSED = "the integration's service refused the token (401); set the integration's secret again, with a token the service takes";
const ADD_FIRST = 'no integration github is added, so nothing was kept or sent: add it first with POST /api/v0/integrations, then set its secret';
const TAKEN = 'an agent named "Builder" already exists';
const RUNNER_WHY = 'a runner lacks browseros. Install it from its site.';
const FORBID = [{ action: 'delete' }, { action: 'applyWorkspace' }];

const TOOLS = [
  { name: 'create_pull_request', kind: 'tool:write' },
  { name: 'get_commit', kind: 'tool:read' },
  { name: 'get_job_logs', kind: 'tool:read' },
];

function service() {
  const s = {
    openapi: OPENAPI as unknown,
    kept: false,
    secret: null as null | { version: string; value: string },
    agents: [] as Record<string, unknown>[],
    // Whether the service keeps secrets, and whether the one set can be used.
    keeps: true,
    unusable: false,
    // Whether this caller may know which secrets are set.
    knows: true,
    // What the token's need carries besides its how.
    need: { short: 'Create a fine-grained token', url: URL_ } as Record<string, string>,
    log: [] as { method: string; path: string; body?: unknown; headers: Record<string, string> }[],
    fail: {} as Record<string, { status: number; error: string }>,
    // Set: a request to this "METHOD path" waits for it.
    hold: {} as Record<string, Promise<void>>,
    // Set: an add waits for it.
    wait: null as null | Promise<void>,
    n: 0,
    // Sends one event on every open stream.
    send: (e: object) => streams.forEach((c) => c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`))),
  };
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });
  const state = () => (!s.secret ? { ready: false, why: NOT_SET } : s.secret.value === GOOD ? { ready: true } : { ready: false, why: REFUSED });
  const view = () => ({
    name: 'github',
    title: 'GitHub',
    secret: 'integration/github',
    mcp: {
      endpoint: 'https://api.githubcopilot.com/mcp/',
      // The service lists its tools only once a token was taken.
      tools: TOOLS.map((t) => (s.secret?.value === GOOD && t.name !== 'get_job_logs' ? { ...t, inputs: { type: 'object' } } : t)),
    },
    remote: '/api/v0/integrations/github/git/',
    from: { package: 'github', version: 7 },
    added: '2026-12-25T07:00:00Z',
    ...state(),
  });
  const secret = () => ({ name: 'integration/github', set: true, set_at: '2026-12-25T07:01:00Z', version: s.secret!.version, ...(s.unusable ? { unusable: true } : {}) });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const { pathname: path } = new URL(url);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    s.log.push({ method, path, body, headers: init.headers as Record<string, string> });
    await s.hold[`${method} ${path}`];
    const f = s.fail[`${method} ${path}`];
    if (f) return json(f.status, { error: f.error });
    switch (`${method} ${path}`) {
      case 'GET /api/v0/openapi.json':
        return json(200, s.openapi);
      case 'GET /api/v0/version':
        return json(200, { version: 'dev' });
      case 'GET /api/v0/sessions':
        return json(200, { store: 'st', seq: 1, sessions: [] });
      case 'GET /api/v0/turns':
        return json(200, { store: 'st', seq: 1, turns: [], next_before: null });
      case 'GET /api/v0/events':
        return new Response(new ReadableStream({ start: (c) => void streams.push(c) }), { status: 200 });
      case 'GET /api/v0/agents':
        return json(200, { agents: s.agents });
      case 'GET /api/v0/harnesses':
        return json(200, { harnesses: [] });
      case 'GET /api/v0/secrets':
        if (!s.keeps) return json(404, { error: 'no such API path' });
        return json(200, { secrets: s.secret ? [secret()] : [] });
      case 'GET /api/v0/packages':
        return json(200, {
          packages: [
            { kind: 'agent', package: 'builder', title: 'Builder', summary: 'Builds one scoped piece of work.', version: 3, source: 'builtin', needs: { policy: { forbid: FORBID } } },
            {
              kind: 'agent',
              package: 'browser',
              title: 'Browser',
              summary: 'Reads pages.',
              version: 1,
              source: 'builtin',
              needs: {
                runner: [
                  { name: 'codex', how: 'Install codex.', met: true },
                  { name: 'browseros', how: 'Install it from its site.', met: false },
                ],
              },
            },
            { kind: 'integration', package: 'github', title: 'GitHub', summary: "GitHub's own tools and git.", version: 7, source: 'builtin', needs: { secret: { how: HOW, ...s.need, ...(s.knows ? { met: !!s.secret } : {}) } } },
            { kind: 'policy', package: 'read_only', title: 'Read only', summary: 'Reads, and nothing else.', version: 1, source: 'framework' },
          ],
        });
      case 'GET /api/v0/packages/integration/github':
        return json(200, { kind: 'integration', package: 'github', version: 7, description: 'The whole <i>text</i> for agents.', spec: {} });
      case 'POST /api/v0/agents': {
        await s.wait;
        const from = (body.from as { package: string }).package;
        const name = from === 'builder' ? 'Builder' : 'Browser';
        if (s.agents.some((a) => a.name === name)) return json(400, { error: `an agent named "${name}" already exists` });
        const a = { id: `a_${from}`, name, harness: 'claude', access: 'subscription', mode: 'copy', home: 'person', from: { package: from, version: 3 }, ...(from === 'builder' ? { ready: true } : { ready: false, why: RUNNER_WHY }) };
        s.agents.push(a);
        return json(201, a);
      }
      case 'GET /api/v0/integrations':
        return json(200, { integrations: s.kept ? [view()] : [], packages: [] });
      case 'POST /api/v0/integrations':
        await s.wait;
        if (JSON.stringify(body) !== '{"from":{"package":"github"}}') return json(400, { error: 'the body must be {"from":{"package":"<name>"}} and nothing else' });
        if (s.kept) return json(409, { error: 'an integration of that name is kept; remove it first' });
        s.kept = true;
        return json(201, view());
      case 'DELETE /api/v0/secrets/integration/github':
        s.secret = null;
        return new Response(null, { status: 204 });
      case 'DELETE /api/v0/integrations/github':
        s.kept = false;
        s.secret = null;
        return new Response(null, { status: 204 });
      case 'PUT /api/v0/secrets/integration/github':
        if (!s.kept) return json(409, { error: ADD_FIRST });
        if (Object.keys(body).join() !== 'value') return json(400, { error: 'the body must be one JSON object with value' });
        s.secret = { version: `v${++s.n}`, value: body.value };
        return json(200, { ...secret(), integration: { name: 'github', title: 'GitHub', hosts: ['api.githubcopilot.com', 'github.com'], secret_set: true, ...state() } });
    }
    return json(404, { error: `no such API path: ${path}` });
  });
  return s;
}

const settle = async () => {
  for (let i = 0; i < 3; i++) await flushTurns();
};
async function open(at: string) {
  sessionStorage.setItem('agentbus.mode', 'live');
  sessionStorage.setItem('agentbus.address', 'http://stand-in');
  sessionStorage.setItem('agentbus.token', 'key');
  window.history.replaceState(null, '', at);
  const { container } = await render(<Cockpit />);
  await settle();
  return container;
}
const writes = (s: ReturnType<typeof service>) => s.log.filter((r) => r.method !== 'GET').map((r) => [r.method, r.path, r.body]);
const pkg = (c: HTMLElement, key: string) => c.querySelector(`[data-package="${key}"]`)!;
const addOf = (c: HTMLElement, key: string) => pkg(c, key).querySelector('.pkg-add') as HTMLButtonElement;
const addedOf = (c: HTMLElement, key: string) => pkg(c, key).querySelector('.row-added')?.textContent;
const INTEGRATIONS = '/packages#integrations';
const sub = (c: HTMLElement, href: string) => c.querySelector(`.pg-list .colbody a[href="${href}"]`);
const press = async (el: Element | null) => {
  await click(el);
  await settle();
};
const card = (c: HTMLElement) => c.querySelector('[data-integration="github"]');
// Its token's row, in Keys, Tokens.
const token = (c: HTMLElement) => c.querySelector('[data-token="integration/github"]');
// The one status mark of a row: its reason, by the name a screen reader reads.
const wrong = (el: Element | null) => el?.querySelector('[data-state]')?.getAttribute('aria-label');
const nav = (c: HTMLElement, page: string) => c.querySelector(`.side-links a[href="/${page}"]`);
const tools = (c: HTMLElement) => c.querySelector('.info-panel h2 ~ .kvs')?.textContent;
async function setToken(c: HTMLElement, value: string) {
  if (!token(c)!.querySelector('input')) await click(token(c)!.querySelector('.act-edit'));
  const input = token(c)!.querySelector('input') as HTMLInputElement;
  expect(input.type).toBe('password');
  expect(input.closest('form')).toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press(token(c)!.querySelector('.key-save'));
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('Packages', () => {
  it('reads the model keys kept, for the agent form it opens', async () => {
    const s = service();
    await open('/packages');
    expect(s.log.some((x) => x.path === '/api/v0/secrets')).toBe(true);
  });

  it('has a sub-panel for agents and integrations, and lists each package with what it is and what it still needs', async () => {
    service();
    const c = await open('/packages');
    expect([...c.querySelectorAll('.side-links .side-link')].map((x) => x.textContent)).toEqual(['Cockpit', 'Library', 'Keys', 'Packages', 'Machines', 'Feedback']);
    // A policy package makes nothing yet, so it is not here.
    expect([...c.querySelectorAll('[data-package]')].map((x) => x.getAttribute('data-package'))).toEqual(['agent/builder', 'agent/browser']);
    expect([...c.querySelectorAll('.pg-list .colbody .prow')].map((x) => [x.textContent, x.getAttribute('href')])).toEqual([
      ['Agents', '/packages'],
      ['Integrations', INTEGRATIONS],
    ]);
    expect(pkg(c, 'agent/builder').textContent).toContain('Builds one scoped piece of work.');
    // Its version, and its key's lines, each in its column.
    expect([...pkg(c, 'agent/builder').querySelectorAll('.row-d')].map((x) => x.textContent)).toEqual(['v3', 'all its maker may', 'delete, apply workspace']);
    // Nothing is said of one that needs nothing, nor of a need that is met.
    expect(wrong(pkg(c, 'agent/builder'))).toBeUndefined();
    expect(wrong(pkg(c, 'agent/browser'))).toBe('browseros needed');
    expect(pkg(c, 'agent/browser').textContent).not.toContain('codex');
    await press(sub(c, INTEGRATIONS));
    expect(window.location.pathname + window.location.hash).toBe(INTEGRATIONS);
    expect(c.querySelector('.pg-main h2')?.textContent).toBe('Integrations');
    expect([...c.querySelectorAll('[data-package]')].map((x) => x.getAttribute('data-package'))).toEqual(['integration/github']);
    expect(wrong(pkg(c, 'integration/github'))).toBe('Token needed');
    // The long how-to waits behind the info icon.
    expect(c.querySelector('.pg-main')?.textContent).not.toContain(HOW);
    // Read-only: nothing to fill in.
    expect(c.querySelectorAll('.pg-main input, .pg-main select, .pg-main textarea')).toHaveLength(0);
    // And back to the first one.
    await press(sub(c, '/packages'));
    expect(window.location.hash).toBe('');
    expect(pkg(c, 'agent/builder')).not.toBeNull();
  });

  it("a need's short line is an outside link that says where it goes, and its how opens in the side panel as text", async () => {
    service();
    const c = await open(INTEGRATIONS);
    const a = pkg(c, 'integration/github').querySelector('.need a') as HTMLAnchorElement;
    expect(a.textContent?.trim()).toBe('Create a fine-grained token');
    expect([a.href, a.target, a.rel]).toEqual([URL_, '_blank', 'noopener noreferrer']);
    expect(a.getAttribute('aria-label')).toBe('Create a fine-grained token (github.com, opens in a new tab)');
    expect(a.title).toBe(a.getAttribute('aria-label'));
    const info = pkg(c, 'integration/github').querySelector('.need .act-info') as HTMLButtonElement;
    info.focus();
    await click(info);
    const panel = c.querySelector('.info-panel')!;
    expect(panel.querySelector('.info-text')?.textContent).toBe(HOW);
    expect(panel.querySelector('b')).toBeNull();
    // Focus stays where the person is; Esc closes the pane from there.
    expect(document.activeElement).toBe(info);
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(c.querySelector('.info-panel')).toBeNull();
    expect(document.activeElement).toBe(info);
    // A click on the package opens its whole description, read then.
    await press(pkg(c, 'integration/github'));
    expect(c.querySelector('.info-panel .info-text')?.textContent).toBe('The whole <i>text</i> for agents.');
  });

  it.each([
    ['http', { short: 'Get a token', url: 'http://github.com/x' }, 'Token needed: Get a token'],
    ['javascript', { short: 'Get a token', url: 'javascript:alert(1)' }, 'Token needed: Get a token'],
    ['no address', { short: 'Get a token' }, 'Token needed: Get a token'],
    ['no short line, as on an older service', {}, 'Token needed'],
  ])('a need with %s is text, never a link', async (_what, need, text) => {
    service().need = need as Record<string, string>;
    const c = await open(INTEGRATIONS);
    const n = pkg(c, 'integration/github').querySelector('.need')!;
    expect(n.textContent).toBe(text);
    expect(n.querySelector('a')).toBeNull();
    expect(n.querySelector('.act-info')).not.toBeNull();
  });

  it('says neither met nor not met when the service does not', async () => {
    service().knows = false;
    const c = await open(INTEGRATIONS);
    expect(wrong(pkg(c, 'integration/github'))).toBeUndefined();
    expect(pkg(c, 'integration/github').querySelector('.need')?.textContent).not.toContain('needed');
  });

  it('an unmet need does not disable Add; adding GitHub sends its name alone and stays, and the row says it is added', async () => {
    const s = service();
    const c = await open(INTEGRATIONS);
    const b = addOf(c, 'integration/github');
    // The shared button, with its word.
    expect([b.className.includes('btn btn-secondary'), b.textContent, b.disabled]).toEqual([true, 'Add', false]);
    await press(b);
    expect(writes(s)).toEqual([['POST', '/api/v0/integrations', { from: { package: 'github' } }]]);
    expect(window.location.pathname + window.location.hash).toBe(INTEGRATIONS);
    expect(addOf(c, 'integration/github')).toBeNull();
    expect(addedOf(c, 'integration/github')).toMatch(/^Added ./);
    // It is in Library, which says what it needs and has no field for it.
    await press(nav(c, 'agents'));
    await press(sub(c, '/integrations'));
    expect(wrong(card(c))).toBe('Token needed');
    expect(c.querySelector('.pg-main input')).toBeNull();
    // Its tools were not read yet, so none is called not offered.
    await press(card(c));
    expect(tools(c)).not.toContain('Not offered');
  });

  it('adding an agent sends the package alone and stays; its package is added while an agent made from it exists', async () => {
    const s = service();
    // One made by hand, from no package: it marks none as added.
    s.agents.push({ id: 'a_old', name: 'Old', harness: 'claude', access: 'subscription', mode: 'copy' });
    let c = await open('/packages');
    expect(addOf(c, 'agent/browser').disabled).toBe(false);
    await press(addOf(c, 'agent/builder'));
    expect(writes(s)).toEqual([['POST', '/api/v0/agents', { from: { package: 'builder' } }]]);
    expect(window.location.pathname).toBe('/packages');
    expect(addOf(c, 'agent/builder')).toBeNull();
    expect(addedOf(c, 'agent/builder')).toBe('Added');
    expect(addOf(c, 'agent/browser').disabled).toBe(false);
    await press(nav(c, 'agents'));
    expect([...c.querySelectorAll('[data-agent]')].map((x) => x.getAttribute('data-agent'))).toEqual(['a_old', 'a_builder']);
    // The agent gone, the package can be added again.
    unmountAll();
    s.agents.pop();
    c = await open('/packages');
    expect(addOf(c, 'agent/builder')).not.toBeNull();
  });

  it("a refused add shows the service's words on that package and stays", async () => {
    const s = service();
    s.agents.push({ id: 'a_old', name: 'Builder', harness: 'claude', access: 'subscription', mode: 'copy' });
    const c = await open('/packages');
    await press(addOf(c, 'agent/builder'));
    expect(pkg(c, 'agent/builder').querySelector('.form-error')?.textContent).toBe(TAKEN);
    expect(c.querySelectorAll('.pg-main .form-error')).toHaveLength(1);
    expect(window.location.pathname).toBe('/packages');
    expect(addOf(c, 'agent/builder').disabled).toBe(false);
  });

  it('two presses add once, and one who left the page meanwhile is not taken anywhere', async () => {
    const s = service();
    let go!: () => void;
    s.wait = new Promise((r) => (go = r));
    const c = await open(INTEGRATIONS);
    const b = addOf(c, 'integration/github');
    await act(async () => {
      b.click();
      b.click();
    });
    expect(b.disabled).toBe(true);
    await press(nav(c, 'models') ?? nav(c, 'keys'));
    await act(async () => go());
    await settle();
    expect(writes(s)).toHaveLength(1);
    expect(window.location.pathname).toBe('/models');
  });

  it('a catalog that cannot be read says why, and reads again', async () => {
    const s = service();
    s.fail['GET /api/v0/packages'] = { status: 500, error: 'the packages could not be read' };
    const c = await open('/packages');
    expect(c.querySelector('.pg-main .form-error')?.textContent).toContain('the packages could not be read');
    s.fail = {};
    await press(c.querySelector('.pg-main .form-error button'));
    expect(pkg(c, 'agent/builder')).not.toBeNull();
    expect(c.querySelector('.pg-main .form-error')).toBeNull();
  });
});

describe('Integrations', () => {
  it('with none added: no token to set, and + New goes to the integrations in Packages', async () => {
    service();
    const c = await open('/integrations');
    expect(c.querySelector('.pg-main .empty')?.textContent).toBe('No integrations.');
    expect(c.querySelector('.pg-main input')).toBeNull();
    await press(c.querySelector('.new-integration'));
    expect(window.location.pathname + window.location.hash).toBe(INTEGRATIONS);
  });

  it('with every one added: no + New, which would lead nowhere; with the packages not read, it stays', async () => {
    const s = service();
    s.kept = true;
    let c = await open('/integrations');
    expect(card(c)).not.toBeNull();
    expect(c.querySelector('.new-integration')).toBeNull();
    unmountAll();
    s.fail['GET /api/v0/packages'] = { status: 500, error: 'not read' };
    c = await open('/integrations');
    expect(card(c)).not.toBeNull();
    expect(c.querySelector('.new-integration')).not.toBeNull();
  });

  it("Library links to Keys, where the token is set on its own row: sent alone, it says where it goes, and what is wrong is the service's words", async () => {
    const s = service();
    s.kept = true;
    const c = await open('/integrations');
    expect(wrong(card(c))).toBe('Token needed');
    const link = card(c)!.querySelector('.need a')!;
    expect([link.textContent?.trim(), link.getAttribute('href')]).toEqual(['Set it in Keys', '/tokens']);
    await press(link);
    expect(window.location.pathname).toBe('/tokens');
    // The row names its integration, and says how to make a token.
    expect(token(c)!.querySelector('.row-name')?.textContent).toBe('GitHub token');
    expect(token(c)!.textContent).toContain('For the GitHub integration');
    expect(token(c)!.querySelector('.need a')?.getAttribute('href')).toBe(URL_);
    // With no token set yet there is nothing to cancel, and never a Reset.
    const buttons = () => [...token(c)!.querySelectorAll('.cs-input button')].map((b) => b.textContent);
    expect(buttons()).toEqual(['Save']);
    await act(async () => {
      const input = token(c)!.querySelector('input') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, BAD);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(buttons()).toEqual(['Save']);
    await setToken(c, BAD);
    expect(wrong(token(c))).toBe(REFUSED);
    expect(c.querySelector('.int-went')?.textContent).toBe('The GitHub token goes to api.githubcopilot.com, github.com.');
    // Once a token is set, editing it offers Save and Cancel (no Reset), and Cancel closes the row.
    await click(token(c)!.querySelector('.act-edit'));
    await act(async () => {
      const input = token(c)!.querySelector('input') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, GOOD);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(buttons()).toEqual(['Save', 'Cancel']);
    await click(token(c)!.querySelector('.key-cancel'));
    expect(token(c)!.querySelector('input')).toBeNull();
    await setToken(c, GOOD);
    expect(wrong(token(c))).toBeUndefined();
    await press(nav(c, 'agents'));
    await press(sub(c, '/integrations'));
    expect(wrong(card(c))).toBeUndefined();
    await press(card(c));
    expect(tools(c)).toContain('Readsget_commit');
    expect(tools(c)).toContain('Writescreate_pull_request');
    expect(tools(c)).toContain('Not offeredget_job_logs');
    expect(c.querySelector('.info-panel h2 ~ .kvs code')?.textContent).toBe('$AGENTBUS_URL/api/v0/integrations/github/git/<owner>/<repo>.git');
    const puts = s.log.filter((r) => r.method === 'PUT');
    expect(puts.map((r) => r.body)).toEqual([{ value: BAD }, { value: GOOD }]);
    expect([puts[0].headers['If-None-Match'], puts[1].headers['If-Match']]).toEqual(['*', '"v1"']);
    expect(document.documentElement.outerHTML).not.toContain('github_pat_FAKE');
  });

  it('how to make a token closes once the token is set, and the row opens and closes as any row', async () => {
    const s = service();
    s.kept = true;
    s.knows = true;
    const c = await open('/tokens');
    await press(token(c)!.querySelector('.need .act-info'));
    expect(c.querySelector('.info-panel')).not.toBeNull();
    await setToken(c, GOOD);
    expect(wrong(token(c))).toBeUndefined();
    expect(c.querySelector('.info-panel')).toBeNull();
    await press(token(c));
    expect(c.querySelector('.info-panel')).not.toBeNull();
    await press(token(c));
    expect(c.querySelector('.info-panel')).toBeNull();
  });

  it('its token alone can be removed, after asking, and the integration stays', async () => {
    const s = service();
    s.kept = true;
    s.secret = { version: 'v1', value: GOOD };
    const c = await open('/tokens');
    await click(token(c)!.querySelector('.act-remove'));
    expect(c.querySelector('.key-remove-ask')?.textContent).toContain('Agents cannot use its tools. To bring it back, set the token again.');
    expect(writes(s)).toEqual([]);
    await press(c.querySelector('.key-remove-ask .confirm-go'));
    expect(writes(s).map((w) => w.slice(0, 2))).toEqual([['DELETE', '/api/v0/secrets/integration/github']]);
    expect(wrong(token(c))).toBe('Token needed');
    // Nothing left to remove; its field is open again.
    expect(token(c)!.querySelector('.act-remove')).toBeNull();
    expect(token(c)!.querySelector('input')).not.toBeNull();
  });

  it('a service that keeps no secrets says so, with no field; a token that cannot be used says so', async () => {
    const s = service();
    s.kept = true;
    s.keeps = false;
    let c = await open('/tokens');
    expect(c.querySelector('.pg-main .empty')?.textContent).toBe('This service keeps no tokens.');
    expect(token(c)).toBeNull();
    expect(c.querySelector('.pg-main input')).toBeNull();
    unmountAll();
    s.keeps = true;
    s.unusable = true;
    s.secret = { version: 'v1', value: GOOD };
    c = await open('/tokens');
    expect(wrong(token(c))).toBe('It cannot be used. Set it again.');
  });

  it('its token changed elsewhere: Remove works on the second press, with the version read since', async () => {
    const s = service();
    s.kept = true;
    s.secret = { version: 'v1', value: GOOD };
    const c = await open('/tokens');
    await click(token(c)!.querySelector('.act-remove'));
    s.secret = { version: 'v2', value: GOOD };
    s.fail['DELETE /api/v0/secrets/integration/github'] = { status: 412, error: 'version changed' };
    await press(c.querySelector('.key-remove-ask .confirm-go'));
    delete s.fail['DELETE /api/v0/secrets/integration/github'];
    await press(c.querySelector('.key-remove-ask .confirm-go'));
    expect(s.log.filter((r) => r.method === 'DELETE').map((r) => r.headers['If-Match'])).toEqual(['"v1"', '"v2"']);
    expect(c.querySelector('.key-remove-ask')).toBeNull();
  });

  it('one removed elsewhere meanwhile: the token is refused in the service\'s words, and asks nothing', async () => {
    const s = service();
    s.kept = true;
    const c = await open('/tokens');
    s.fail['PUT /api/v0/secrets/integration/github'] = { status: 409, error: ADD_FIRST };
    await setToken(c, GOOD);
    expect(token(c)!.querySelector('.cs-why')?.textContent).toBe(ADD_FIRST);
    expect(c.querySelector('[role="alertdialog"], [role="dialog"]')).toBeNull();
    expect(writes(s)).toHaveLength(1);
  });

  it('removes one after asking once, with its token', async () => {
    const s = service();
    s.kept = true;
    s.secret = { version: 'v1', value: GOOD };
    const c = await open('/integrations');
    await click(card(c)!.querySelector('.act-remove'));
    const ask = c.querySelector('.int-remove-ask')!;
    expect(ask.textContent).toContain('Agents lose its tools and AgentBus forgets its token. To bring it back, add it from Packages and set the token again in Keys.');
    expect(writes(s)).toEqual([]);
    s.fail['DELETE /api/v0/integrations/github'] = { status: 500, error: 'the change could not be saved' };
    await press(ask.querySelector('.confirm-go'));
    expect(ask.textContent).toContain('the change could not be saved');
    expect(card(c)).not.toBeNull();
    s.fail = {};
    await press(ask.querySelector('.confirm-go'));
    expect(c.querySelector('.int-remove-ask')).toBeNull();
    expect(card(c)).toBeNull();
  });

  it('a service without this form of them has neither page, and is asked for neither', async () => {
    const s = service();
    s.openapi = { ...OPENAPI, components: { schemas: { ...OPENAPI.components.schemas, IntegrationRequest: { properties: { from: {}, with: {} } } } } };
    expect(hasIntegrations(s.openapi)).toBe(false);
    expect(hasIntegrations(OPENAPI)).toBe(true);
    const c = await open('/packages');
    expect(nav(c, 'packages')).toBeNull();
    expect(nav(c, 'integrations')).toBeNull();
    await press(nav(c, 'models') ?? nav(c, 'keys'));
    expect(sub(c, '/tokens')).toBeNull();
    expect(s.log.some((r) => /integrations|packages/.test(r.path))).toBe(false);
  });
});

describe("an agent's status", () => {
  it("says why it cannot run in the service's words, and nothing when it can or the service does not say", async () => {
    const s = service();
    const a = { harness: 'claude', access: 'subscription', mode: 'copy' };
    s.agents.push({ ...a, id: 'a_1', name: 'One', ready: true }, { ...a, id: 'a_2', name: 'Two', ready: false, why: RUNNER_WHY }, { ...a, id: 'a_3', name: 'Three' });
    const c = await open('/');
    expect(['a_1', 'a_2', 'a_3'].map((id) => wrong(c.querySelector(`[data-agent="${id}"]`)))).toEqual([undefined, RUNNER_WHY, undefined]);
  });
});
