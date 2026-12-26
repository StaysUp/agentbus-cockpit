// @vitest-environment jsdom
// 0.7.4: the lines on a key decide, and nothing waits for a person. What a save
// did to an agent's key is shown, the box is asked for only on purpose, a
// refusal links to its key, an old record that names what is gone still shows,
// and what was typed is not lost when another page or row opens.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { KeyLinks, Notice, OpenKey } from '../components/Notice';
import { ApiKey } from '../data/apiKeys';
import { LiveDataSource } from '../data/LiveDataSource';
import { modeOf, SavedAgent, SecretStatus } from '../types';
import { click as press, flushTurns, render, unmountAll } from './helpers';

const BASE = 'http://cockpit.test';
const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', policy: {}, version: 1, inherits: [] };
const CI: ApiKey = { id: 'key_00000000000000bb', name: 'ci', policy: {}, version: 3, made_by: ROOT.id, inherits: [ROOT.id] };
const OWN: ApiKey = { id: 'key_00000000000000dd', name: 'agent a_b', policy: {}, version: 1, made_by: ROOT.id, inherits: [ROOT.id], agent: 'a_b' };
const BUILDER: SavedAgent = { id: 'a_b', name: 'Builder', harness: 'claude', access: 'subscription', mode: 'direct', key_id: OWN.id };
const COPY_LINES = { forbid: [{ action: 'permissions' }, { action: 'applyWorkspace' }] };
const KEYED = {
  paths: { '/api/v0/keys/me': { get: {} }, '/api/v0/keys/{id}': { patch: {} }, '/api/v0/keys/{id}/made': { get: {} } },
};

const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
type Body = Record<string, unknown>;

// A fake service. on answers a call before the usual answer.
function service(on: (call: string, body?: Body) => Response | Promise<Response> | undefined = () => undefined) {
  const s = { calls: [] as { call: string; body?: Body; headers: Record<string, string> }[], agents: [BUILDER], secrets: [] as SecretStatus[] };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const call = `${init.method ?? 'GET'} ${new URL(url).pathname.replace('/api/v0', '')}`;
    const body = init.body ? (JSON.parse(String(init.body)) as Body) : undefined;
    s.calls.push({ call, body, headers: init.headers as Record<string, string> });
    const own = await on(call, body);
    if (own) return own;
    switch (call) {
      case 'GET /openapi.json':
        return json(KEYED);
      case 'GET /version':
        return json({ version: 'dev' });
      case 'GET /sessions':
        return json({ store: 'st', seq: 1, sessions: [] });
      case 'GET /agents':
        return json({ agents: s.agents });
      case 'GET /harnesses':
        return json({ harnesses: [{ name: 'claude', label: 'Claude Code', found: true, access: [{ kind: 'subscription', models: [] }, { kind: 'api', models: [], any_model: true, key_name: 'anthropic' }] }] });
      case 'GET /secrets':
        return json({ secrets: s.secrets });
      case 'GET /packages':
        return json({ packages: [] });
      case 'GET /keys':
        return json({ keys: [ROOT, CI, OWN] });
      case 'GET /keys/me':
        return json(ROOT);
      case 'POST /agents':
        return json({ ...body, id: 'a_new', key_id: OWN.id, policy: body?.mode === 'copy' ? COPY_LINES : {} }, 201);
      case 'PUT /agents/a_b':
        return json({ ...BUILDER, ...body });
    }
    return json({ error: 'not found' }, 404);
  });
  return s;
}
const sent = (s: ReturnType<typeof service>, call: string) => s.calls.filter((c) => c.call === call);

async function open(path: string) {
  window.history.replaceState(null, '', path);
  const { container } = await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 't' })} />);
  await flushTurns();
  return container;
}
const click = async (el: Element | null | undefined) => {
  await press(el);
  await flushTurns();
};
// A link's click as a browser sends it: the cockpit's own move replaces the
// browser's.
const follow = async (el: Element | null | undefined) => {
  await act(async () => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
  await flushTurns();
};
const back = async (path: string) => {
  await act(async () => {
    window.history.replaceState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await flushTurns();
};
async function type(el: Element | null, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const submit = async (c: HTMLElement) => {
  await act(async () => (c.querySelector('form.agent-form') as HTMLFormElement).requestSubmit());
  await flushTurns();
};

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe("what a save did to an agent's key", () => {
  it('a new Copy agent is sent with no policy, and the lines its key got are shown, with a link to it', async () => {
    const s = service();
    const c = await open('/agents');
    await click(c.querySelector('.add-agent'));
    await click(c.querySelector('[data-mode="copy"]'));
    await submit(c);
    const body = sent(s, 'POST /agents')[0].body!;
    expect(body.mode).toBe('copy');
    expect(body).not.toHaveProperty('policy');
    expect(c.querySelector('.agent-saved .key-policy')!.textContent).toContain('May not change permissions or apply workspace.');
    await follow(c.querySelector('.agent-saved .key-link'));
    expect(window.location.pathname + window.location.hash).toBe(`/keys#${OWN.id}`);
    await back('/agents');
    expect(c.querySelector('[role="dialog"]')).toBeNull();
  });

  it('a new Direct agent, whose key lost nothing, just closes the form', async () => {
    service();
    const c = await open('/agents');
    await click(c.querySelector('.add-agent'));
    await submit(c);
    expect(c.querySelector('[role="dialog"]')).toBeNull();
  });

  it("an edit of the mode shows the service's warnings", async () => {
    const words = 'mode: the agent works in a copy now, so its key forbids permissions and applyWorkspace from its next turn';
    service((call, body) => (call === 'PUT /agents/a_b' ? json({ ...BUILDER, ...body, warnings: [words] }) : undefined));
    const c = await open('/agents');
    await click(c.querySelector('[data-agent="a_b"] .act-edit'));
    await click(c.querySelector('[data-mode="copy"]'));
    await submit(c);
    expect(c.querySelector('.agent-saved .form-warn')!.textContent).toBe(words);
    await click(c.querySelector('.saved-done'));
    expect(c.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe('running with no box', () => {
  const box = (c: HTMLElement) => c.querySelector('[name="box"]')!;

  it('is off for a new agent, which then names no box; turned on, it is asked for', async () => {
    const s = service();
    const c = await open('/agents');
    await click(c.querySelector('.add-agent'));
    expect(box(c).getAttribute('aria-checked')).toBe('false');
    await submit(c);
    await click(c.querySelector('.add-agent'));
    await click(box(c));
    await submit(c);
    expect(sent(s, 'POST /agents').map((x) => x.body!.box)).toEqual([undefined, 'none']);
    expect(sent(s, 'POST /agents')[0].body).not.toHaveProperty('box');
  });

  it('is taken back with an empty box, and an edit that leaves it alone sends none to an agent in the box', async () => {
    const s = service();
    s.agents = [{ ...BUILDER, box: 'none' }];
    let c = await open('/agents');
    expect(c.querySelector('[data-agent="a_b"]')!.textContent).toContain('Direct, no box');
    await click(c.querySelector('[data-agent="a_b"] .act-edit'));
    expect(box(c).getAttribute('aria-checked')).toBe('true');
    await click(box(c));
    await submit(c);
    unmountAll();
    s.agents = [BUILDER];
    c = await open('/agents');
    await click(c.querySelector('[data-agent="a_b"] .act-edit'));
    await submit(c);
    expect(sent(s, 'PUT /agents/a_b').map((x) => x.body!.box)).toEqual(['', undefined]);
  });

  it('is not offered in a copy, where the box stays', async () => {
    service();
    const c = await open('/agents');
    await click(c.querySelector('.add-agent'));
    await click(c.querySelector('[data-mode="copy"]'));
    expect(box(c)).toBeNull();
  });
});

describe('a refusal', () => {
  const RULE = `${CI.id} forbid createAgent on Agent::**`;

  it('names the key and the line, and its link opens that key', async () => {
    service((call) => (call === 'POST /agents' ? json({ error: `The key ci may not createAgent: ${CI.id} forbids it.`, action: 'createAgent', rule: RULE, side: 'asker', chain: [CI.id, ROOT.id] }, 403) : undefined));
    const c = await open('/agents');
    await click(c.querySelector('.add-agent'));
    await submit(c);
    const said = c.querySelector('.agent-form .form-error')!;
    expect(said.textContent).toBe(`The key ci may not createAgent: ${CI.id} forbids it. The line: ${RULE}.`);
    await follow(said.querySelector('a'));
    expect(window.location.pathname + window.location.hash).toBe(`/keys#${CI.id}`);
    expect(c.querySelector('.info-panel')!.getAttribute('aria-label')).toBe('ci');
  });

  it('links no key where the API keys page is not to be had, and never mode_copy', async () => {
    const text = `mode_copy forbid permissions; ${CI.id} forbid box`;
    const plain = await render(<Notice kind="error">{text}</Notice>);
    expect(plain.container.querySelector('a')).toBeNull();
    const linked = await render(
      <OpenKey.Provider value={() => undefined}>
        <KeyLinks text={text} />
      </OpenKey.Provider>,
    );
    expect(linked.container.textContent).toBe(text);
    expect([...linked.container.querySelectorAll('a')].map((a) => a.textContent)).toEqual([CI.id]);
  });

  it('says so when the key is no longer in the list', async () => {
    service();
    const c = await open('/keys#key_00000000000000ff');
    expect(c.querySelector('.form-warn')!.textContent).toContain('key_00000000000000ff is not in the list');
  });
});

describe('an old record that names what is gone', () => {
  it('shows a Sandbox session as Copy, one held for a person as working, and opens it', async () => {
    const at = '2026-12-01T10:00:00Z';
    const row = { id: 's_old', title: 'old one', agent: 'claude', client: 'claude', mode: 'sandbox', sandbox: true, state: 'waiting-for-approval', started: at, last: at, open: false, turns: 1, usage: { input_tokens: 0, output_tokens: 0 } };
    const events = [
      { id: 'e1', seq: 1, kind: 'turn.started', time: at, session: 's_old', turn: 't_1', text: 'hi', agent: 'claude' },
      { id: 'e2', seq: 2, kind: 'approval.requested', time: at, session: 's_old', turn: 't_1', approval: 'ap_1', commands: ['git push'], rules: ['git push'] },
    ];
    service((call) => {
      if (call === 'GET /sessions') return json({ store: 'st', seq: 2, sessions: [row] });
      if (call === 'GET /turns') return json({ store: 'st', seq: 2, turns: [{ id: 't_1', session: 's_old', number: 1, agent: 'claude', folder: '/w', state: 'waiting-for-approval', started: at, started_seq: 1 }], next_before: null });
      if (call === 'GET /sessions/s_old/events') return json({ store: 'st', events, next_after: null });
      return undefined;
    });
    const c = await open('/');
    await click(c.querySelector('[data-session="s_old"]'));
    expect(c.querySelector('[data-session="s_old"] .s-icons .live')!.getAttribute('title')).toBe('working');
    expect(c.querySelector('.c-where')!.textContent).toBe('Copy');
    expect(c.textContent).not.toMatch(/waiting for approval|Sandbox/);
    expect(modeOf({ mode: 'sandbox' })).toBe('copy');
  });
});

describe('nothing typed is lost', () => {
  const lines = (c: HTMLElement, id: string) => c.querySelector(`[data-key="${id}"] [name="lines"]`) as HTMLTextAreaElement | null;
  const edit = (c: HTMLElement, id: string) => c.querySelector(`[data-key="${id}"] .act-edit`);
  const TYPED = '{"forbid": [{"action": "send"}]}';

  it("a key's lines stay when Edit is pressed on another key, when they are folded, and when another page opens", async () => {
    service();
    const c = await open('/keys');
    await click(edit(c, CI.id));
    await type(lines(c, CI.id), TYPED);
    await click(edit(c, OWN.id));
    expect(lines(c, CI.id)!.value).toBe(TYPED);
    expect(lines(c, OWN.id)).not.toBeNull();
    await click(edit(c, CI.id));
    expect(lines(c, CI.id)).toBeNull();
    await click(edit(c, CI.id));
    expect(lines(c, CI.id)!.value).toBe(TYPED);
    await back('/models');
    await back('/keys');
    expect(lines(c, CI.id)!.value).toBe(TYPED);
    // Reset lets it go.
    await click(c.querySelector(`[data-key="${CI.id}"] .pg-reset`));
    await click(edit(c, CI.id));
    await click(edit(c, CI.id));
    expect(lines(c, CI.id)!.value).toBe('{}');
  });

  it("an agent's edits stay when Models is opened from its form, and go when it is cancelled", async () => {
    service();
    const c = await open('/agents');
    const name = () => c.querySelector('.agent-form [name="name"]') as HTMLInputElement;
    await click(c.querySelector('[data-agent="a_b"] .act-edit'));
    await type(name(), 'Builder two');
    await click(c.querySelector('[data-access="api"]'));
    await follow(c.querySelector('.key-open'));
    expect(window.location.pathname).toBe('/models');
    await back('/agents');
    expect(name().value).toBe('Builder two');
    expect(c.querySelector('[data-access="api"]')!.getAttribute('aria-checked')).toBe('true');
    await click(c.querySelector('.dlg-cancel'));
    await click(c.querySelector('[data-agent="a_b"] .act-edit'));
    expect(name().value).toBe('Builder');
  });

  const openForm = (c: HTMLElement) => click(c.querySelector('[data-agent="a_b"] .act-edit'));
  const keyLines = (c: HTMLElement) => c.querySelector('.agent-form [name="lines"]') as HTMLTextAreaElement | null;
  const editKey = (c: HTMLElement) => click(c.querySelector('.agent-form .key-policy .act-edit'));

  it("an agent's form does not save over its key's typed lines, and says so", async () => {
    const s = service();
    const c = await open('/agents');
    await openForm(c);
    await editKey(c);
    await type(keyLines(c), TYPED);
    await submit(c);
    expect(sent(s, 'PUT /agents/a_b')).toHaveLength(0);
    expect(c.querySelector('.agent-form')!.textContent).toContain('The lines of its key are not saved. Save or reset them first.');
    expect(keyLines(c)!.value).toBe(TYPED);
    await click(c.querySelector('.agent-form .key-edit .pg-reset'));
    await submit(c);
    expect(sent(s, 'PUT /agents/a_b')).toHaveLength(1);
    expect(c.querySelector('.agent-form')).toBeNull();
  });

  it("cancelling an agent's form drops the lines typed in it, and keeps those typed on the API keys page", async () => {
    service();
    const c = await open('/agents');
    await openForm(c);
    await editKey(c);
    await type(keyLines(c), TYPED);
    await click(c.querySelector('.dlg-cancel'));
    await back('/keys');
    expect(lines(c, OWN.id)).toBeNull();
    await click(edit(c, OWN.id));
    await type(lines(c, OWN.id), TYPED);
    await back('/agents');
    await openForm(c);
    expect(keyLines(c)!.value).toBe(TYPED);
    await click(c.querySelector('.dlg-cancel'));
    await back('/keys');
    expect(lines(c, OWN.id)!.value).toBe(TYPED);
  });

  it("cancelling an agent's form after opening Models still drops lines typed in it, and keeps those typed on API keys", async () => {
    service();
    const c = await open('/agents');
    // Lines typed in the form stay while Models is open, and still go on Cancel.
    await openForm(c);
    await editKey(c);
    await type(keyLines(c), TYPED);
    await click(c.querySelector('[data-access="api"]'));
    await follow(c.querySelector('.key-open'));
    expect(window.location.pathname).toBe('/models');
    await back('/agents');
    expect(keyLines(c)!.value).toBe(TYPED);
    await click(c.querySelector('.dlg-cancel'));
    await back('/keys');
    expect(lines(c, OWN.id)).toBeNull();
    // Lines typed on the API keys page still stay after the same round trip.
    await click(edit(c, OWN.id));
    await type(lines(c, OWN.id), TYPED);
    await back('/agents');
    await openForm(c);
    await click(c.querySelector('[data-access="api"]'));
    await follow(c.querySelector('.key-open'));
    await back('/agents');
    expect(keyLines(c)!.value).toBe(TYPED);
    await click(c.querySelector('.dlg-cancel'));
    await back('/keys');
    expect(lines(c, OWN.id)!.value).toBe(TYPED);
  });

  it("cancelling an agent's form follows who owns the key draft after API keys changes it mid-navigation", async () => {
    service();
    const c = await open('/agents');
    // Form opened with no draft; lines typed on API keys while suspended stay on Cancel.
    await openForm(c);
    await click(c.querySelector('[data-access="api"]'));
    await follow(c.querySelector('.key-open'));
    await back('/keys');
    await click(edit(c, OWN.id));
    await type(lines(c, OWN.id), TYPED);
    await back('/agents');
    expect(keyLines(c)!.value).toBe(TYPED);
    await click(c.querySelector('.dlg-cancel'));
    await back('/keys');
    expect(lines(c, OWN.id)!.value).toBe(TYPED);
    // API keys draft reset while suspended; new lines typed in the form go on Cancel.
    await back('/agents');
    await openForm(c);
    await click(c.querySelector('[data-access="api"]'));
    await follow(c.querySelector('.key-open'));
    await back('/keys');
    await click(c.querySelector(`[data-key="${OWN.id}"] .pg-reset`));
    await back('/agents');
    await editKey(c);
    await type(keyLines(c), TYPED);
    await click(c.querySelector('.dlg-cancel'));
    await back('/keys');
    expect(lines(c, OWN.id)).toBeNull();
  });

  it('a key set in Models shows as set when the form is back', async () => {
    const s = service();
    const c = await open('/agents');
    await openForm(c);
    await click(c.querySelector('[data-access="api"]'));
    expect(c.querySelector('.agent-form')!.textContent).toContain('Not set');
    await follow(c.querySelector('.key-open'));
    s.secrets = [{ name: 'model/anthropic', set: true, version: '1' } as SecretStatus];
    await back('/agents');
    expect(c.querySelector('.key-open')).not.toBeNull();
    expect(c.querySelector('.agent-form')!.textContent).not.toContain('Not set');
  });
});

describe('an agent added from a package', () => {
  const PACKS = {
    paths: { ...KEYED.paths, '/api/v0/integrations': { get: {}, post: {} }, '/api/v0/integrations/{id}': { get: {}, delete: {} } },
    components: {
      schemas: {
        IntegrationView: { properties: { name: {}, ready: {}, why: {} } },
        IntegrationRequest: { properties: { from: {} } },
        PackageFacts: { properties: { package: {}, needs: {} } },
      },
    },
  };
  const PACKED = { kind: 'agent', package: 'builder', title: 'Builder', summary: 'Builds.', version: 1, source: 'builtin', needs: {} };

  it('shows the lines its key got on the Packages page, where the add leaves you', async () => {
    service((call) => {
      if (call === 'GET /openapi.json') return json(PACKS);
      if (call === 'GET /packages') return json({ packages: [PACKED] });
      if (call === 'GET /integrations') return json({ integrations: [] });
      if (call === 'POST /agents') return json({ ...BUILDER, id: 'a_new', mode: 'copy', policy: COPY_LINES }, 201);
      return undefined;
    });
    const c = await open('/packages');
    await click(c.querySelector('[data-package="agent/builder"] .pkg-add'));
    await flushTurns();
    expect(window.location.pathname).toBe('/packages');
    expect(c.querySelector('.agent-saved')!.textContent).toContain('May not change permissions');
  });

  it('shows the lines its key got though its page was left before the answer, and moves nobody', async () => {
    let answer: (r: Response) => void = () => undefined;
    service((call) => {
      if (call === 'GET /openapi.json') return json(PACKS);
      if (call === 'GET /packages') return json({ packages: [PACKED] });
      if (call === 'GET /integrations') return json({ integrations: [] });
      if (call === 'POST /agents') return new Promise<Response>((r) => (answer = r));
      return undefined;
    });
    const c = await open('/packages');
    await click(c.querySelector('[data-package="agent/builder"] .pkg-add'));
    await back('/settings');
    await act(async () => answer(json({ ...BUILDER, id: 'a_new', mode: 'copy', policy: COPY_LINES }, 201)));
    await flushTurns();
    expect(window.location.pathname).toBe('/settings');
    await back('/agents');
    expect(c.querySelector('.agent-saved')!.textContent).toContain('May not change permissions');
  });
});

describe('a model key changed elsewhere', () => {
  const KEY = (version: string): SecretStatus => ({ name: 'model/anthropic', set: true, version, set_at: '2026-12-20T08:00:00Z', set_by: { kind: 'person', key_name: `v${version}` } as never });
  const row = (c: HTMLElement) => c.querySelector('[data-secret="model/anthropic"]')!;

  it('Remove works on the second press, with the version read since', async () => {
    const s = service((call) => {
      if (call !== 'DELETE /secrets/model/anthropic') return undefined;
      if (sent(s, call).length > 1) {
        s.secrets = [];
        return json(null, 204);
      }
      s.secrets = [KEY('2')];
      return json({ error: 'version changed' }, 412);
    });
    s.secrets = [KEY('1')];
    const c = await open('/models');
    await click(row(c).querySelector('.act-remove'));
    await click(c.querySelector('.confirm-go'));
    expect(c.querySelector('.confirm-refused')!.textContent).toBe('version changed');
    await click(c.querySelector('.confirm-go'));
    expect(sent(s, 'DELETE /secrets/model/anthropic').map((x) => x.headers['If-Match'])).toEqual(['"1"', '"2"']);
    expect(c.querySelector('[role="alertdialog"]')).toBeNull();
    expect(c.querySelector('[data-secret]')).toBeNull();
  });

  it('a save that ends after its field closed still refreshes the row', async () => {
    let answer: (r: Response) => void = () => undefined;
    const s = service((call) => (call === 'PUT /secrets/model/anthropic' ? new Promise<Response>((r) => (answer = r)) : undefined));
    s.secrets = [KEY('1')];
    const c = await open('/models');
    await click(row(c).querySelector('.act-edit'));
    await type(c.querySelector('input[type="password"]'), 'sk-fake');
    await click(c.querySelector('.key-save'));
    await click(row(c).querySelector('.act-edit'));
    expect(c.querySelector('input[type="password"]')).toBeNull();
    s.secrets = [KEY('2')];
    await act(async () => answer(json(KEY('2'))));
    await flushTurns();
    expect(row(c).textContent).toContain('v2');
  });
});
