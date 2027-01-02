// @vitest-environment jsdom
// 0.7.4: the lines on a key decide, and nothing waits for a person. What a save
// did to an agent's key is shown, the box is no choice, a
// refusal links to its key, an old record that names what is gone still shows,
// and what was typed is not lost when another page or row opens.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { KeyLinks, Notice, OpenKey } from '../components/Notice';
import { ApiKey } from '../data/apiKeys';
import { LiveDataSource } from '../data/LiveDataSource';
import { SavedAgent, SecretStatus } from '../types';
import { choose, click as press, flushTurns, render, unmountAll } from './helpers';

const BASE = 'http://cockpit.test';
const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', policy: {}, version: 1, inherits: [] };
const CI: ApiKey = { id: 'key_00000000000000bb', name: 'ci', policy: {}, version: 3, made_by: ROOT.id, inherits: [ROOT.id] };
const OWN: ApiKey = { id: 'key_00000000000000dd', name: 'agent a_b', policy: {}, version: 1, made_by: ROOT.id, inherits: [ROOT.id], agent: 'a_b' };
const BUILDER: SavedAgent = { id: 'a_b', name: 'Builder', harness: 'claude', access: 'subscription', mode: 'direct', key_id: OWN.id };
const COPY_LINES = { forbid: [{ action: 'permissions' }, { action: 'applyWorkspace' }] };

const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
type Body = Record<string, unknown>;
// One that lists no lines.
const CLAUDE = { kind: 'agent', package: 'claude', title: 'Claude', version: 1, spec: { name: 'claude', harness: 'claude', access: 'subscription', mode: 'direct' } };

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
        return json({ packages: [CLAUDE] });
      case 'GET /packages/agent/claude':
        return json(CLAUDE);
      case 'GET /keys':
        return json({ keys: [ROOT, CI, OWN] });
      case 'GET /keys/me':
        return json(ROOT);
      case 'POST /agents':
        return json({ ...body, name: 'x', id: 'a_new', key_id: OWN.id, policy: (body?.from as Body | undefined)?.package === 'worker' ? COPY_LINES : {} }, 201);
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
  it('a new Copy agent is sent with no policy, and no window tells of the lines its key got', async () => {
    const pkg = { kind: 'agent', package: 'worker', title: 'Worker', version: 1, spec: { name: 'Worker', harness: 'claude', access: 'subscription', mode: 'copy' } };
    const s = service((call) => (call === 'GET /packages' ? json({ packages: [CLAUDE, pkg] }) : call === 'GET /packages/agent/worker' ? json(pkg) : undefined));
    const c = await open('/agents');
    await click(c.querySelector('.add-agent'));
    await choose(c, 'package', 'worker');
    await flushTurns();
    await submit(c);
    const body = sent(s, 'POST /agents')[0].body!;
    expect(body).toEqual({ from: { package: 'worker' } });
    expect(c.querySelector('[role="dialog"]')).toBeNull();
    expect(c.querySelector('.ag-warned')).toBeNull();
  });

  it('a new Direct agent, whose key lost nothing, just closes the form', async () => {
    service();
    const c = await open('/agents');
    await click(c.querySelector('.add-agent'));
    await submit(c);
    expect(c.querySelector('[role="dialog"]')).toBeNull();
  });

  it("an edit shows the service's warnings", async () => {
    const words = 'box: its key does not allow none, so its turns will end failed';
    service((call, body) => (call === 'PUT /agents/a_b' ? json({ ...BUILDER, ...body, warnings: [words] }) : undefined));
    const c = await open('/agents');
    await click(c.querySelector('[data-agent="a_b"] .act-edit'));
    await submit(c);
    expect(c.querySelector('[role="dialog"]')).toBeNull();
    expect(c.querySelector('.ag-warned')!.textContent).toBe(`${BUILDER.name}: ${words}`);
  });

  it('a warning is said though the list could not be read again, and goes with its agent', async () => {
    let down = false;
    const s = service((call, body) => {
      if (call === 'GET /agents' && down) return json({ error: 'busy' }, 503);
      if (call === 'DELETE /agents/a_new') return json(null, 204);
      if (call !== 'POST /agents') return undefined;
      down = true;
      return json({ ...BUILDER, ...body, id: 'a_new', name: 'Late', warnings: ['nothing is named old'] }, 201);
    });
    const c = await open('/agents');
    await click(c.querySelector('.add-agent'));
    await submit(c);
    expect(c.querySelector('[data-agent="a_new"]')).toBeNull();
    expect(c.querySelector('.ag-warned')!.textContent).toBe('Late: nothing is named old');
    down = false;
    s.agents = [BUILDER, { ...BUILDER, id: 'a_new', name: 'Late' }];
    await back('/packages');
    await back('/agents');
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await flushTurns();
    await click(c.querySelector('[data-agent="a_new"] .act-remove'));
    await flushTurns();
    await click(c.querySelector('.confirm-go'));
    await flushTurns();
    expect(c.querySelector('.ag-warned')).toBeNull();
  });
});

describe('the box, which is gone', () => {
  it('is named by no save: the service refuses a request that sends it', async () => {
    const s = service();
    s.agents = [BUILDER];
    const c = await open('/agents');
    await click(c.querySelector('.add-agent'));
    expect(c.querySelector('[name="box"]')).toBeNull();
    await submit(c);
    await click(c.querySelector('[data-agent="a_b"] .act-edit'));
    expect(c.querySelector('[name="box"]')).toBeNull();
    await submit(c);
    const saves = [...sent(s, 'POST /agents'), ...sent(s, 'PUT /agents/a_b')];
    expect(saves).toHaveLength(2);
    for (const x of saves) expect(x.body).not.toHaveProperty('box');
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
  it('opens a Copy session whose turn was held for a person', async () => {
    const at = '2026-12-01T10:00:00Z';
    const row = { id: 's_old', title: 'old one', agent: 'claude', client: 'claude', mode: 'copy', sandbox: true, state: 'working', started: at, last: at, open: false, turns: 1, usage: { input_tokens: 0, output_tokens: 0 } };
    const events = [
      { id: 'e1', seq: 1, kind: 'turn.started', time: at, session: 's_old', turn: 't_1', text: 'hi', agent: 'claude' },
      { id: 'e2', seq: 2, kind: 'approval.requested', time: at, session: 's_old', turn: 't_1', approval: 'ap_1', commands: ['git push'], rules: ['git push'] },
    ];
    service((call) => {
      if (call === 'GET /sessions') return json({ store: 'st', seq: 2, sessions: [row] });
      if (call === 'GET /turns') return json({ store: 'st', seq: 2, turns: [{ id: 't_1', session: 's_old', number: 1, agent: 'claude', folder: '/w', state: 'working', started: at, started_seq: 1 }], next_before: null });
      if (call === 'GET /sessions/s_old/events') return json({ store: 'st', events, next_after: null });
      return undefined;
    });
    const c = await open('/');
    await click(c.querySelector('[data-session="s_old"]'));
    expect(c.querySelector('[data-session="s_old"] .s-icons .live')!.getAttribute('title')).toBe('working');
    expect(c.querySelector('.c-where')!.textContent).toBe('Copy');
    expect(c.textContent).not.toMatch(/waiting for approval|Sandbox/);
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

  it("an agent's edits stay while another page is open over its form, and go when it is cancelled", async () => {
    service();
    const c = await open('/agents');
    const name = () => c.querySelector('.agent-form [name="name"]') as HTMLInputElement;
    await click(c.querySelector('[data-agent="a_b"] .act-edit'));
    await type(name(), 'Builder two');
    await click(c.querySelector('[data-access="api"]'));
    await back('/models');
    await back('/agents');
    expect(name().value).toBe('Builder two');
    expect(c.querySelector('[data-access="api"]')!.getAttribute('aria-checked')).toBe('true');
    await click(c.querySelector('.dlg-cancel'));
    await click(c.querySelector('[data-agent="a_b"] .act-edit'));
    expect(name().value).toBe('Builder');
  });

  it("a new agent's package, its inputs and its edits stay while another page is open over the form", async () => {
    const mine = { ...CLAUDE, package: 'mine', inputs: { properties: { tone: { type: 'string' } } }, spec: { ...CLAUDE.spec, name: 'mine', description: '$inputs.tone' } };
    const s = service((call) => (call === 'GET /packages' ? json({ packages: [CLAUDE, mine] }) : call === 'GET /packages/agent/mine' ? json(mine) : undefined));
    const c = await open('/agents');
    const field = (name: string) => c.querySelector(`.agent-form [name="${name}"]`) as HTMLInputElement;
    await click(c.querySelector('.add-agent'));
    await choose(c, 'package', 'mine');
    await flushTurns();
    await type(field('input-tone'), 'calm');
    await type(field('name'), 'Mine two');
    await back('/models');
    await back('/agents');
    expect([field('input-tone').value, field('name').value]).toEqual(['calm', 'Mine two']);
    await submit(c);
    expect(sent(s, 'POST /agents').map((x) => x.body)).toEqual([{ from: { package: 'mine' }, with: { tone: 'calm' }, name: 'Mine two' }]);
  });

  const openForm = async (c: HTMLElement) => {
    await click(c.querySelector('[data-agent="a_b"] .act-edit'));
  };
  const keyLines = (c: HTMLElement) => c.querySelector('.agent-form [name="lines"]') as HTMLTextAreaElement | null;
  const editKey = (c: HTMLElement) => click(c.querySelector('.agent-key [data-view="lines"]'));

  it("cancelling an agent's form drops the lines typed in it; those typed on the API keys page are that page's own", async () => {
    const s = service();
    const c = await open('/agents');
    await openForm(c);
    await editKey(c);
    await type(keyLines(c), TYPED);
    await click(c.querySelector('.dlg-cancel'));
    await openForm(c);
    await editKey(c);
    expect(keyLines(c)!.value).toBe('{}');
    await click(c.querySelector('.dlg-cancel'));
    await back('/keys');
    expect(lines(c, OWN.id)).toBeNull();
    await click(edit(c, OWN.id));
    await type(lines(c, OWN.id), TYPED);
    await back('/agents');
    await openForm(c);
    await editKey(c);
    expect(keyLines(c)!.value).toBe('{}');
    await submit(c);
    expect(sent(s, `PATCH /keys/${OWN.id}`)).toEqual([]);
    await back('/keys');
    expect(lines(c, OWN.id)!.value).toBe(TYPED);
  });

  it("an agent's typed lines stay while another page is open over its form", async () => {
    service();
    const c = await open('/agents');
    await openForm(c);
    await editKey(c);
    await type(keyLines(c), TYPED);
    await back('/models');
    await back('/agents');
    await editKey(c);
    expect(JSON.parse(keyLines(c)!.value)).toEqual(JSON.parse(TYPED));
  });

  it('a model key pasted in the form is saved with the call the Models page makes, and its field goes', async () => {
    const kept: object[] = [];
    const s = service((call) => {
      if (call === 'GET /secrets') return json({ secrets: kept });
      if (call !== 'PUT /secrets/model/anthropic') return undefined;
      kept.push({ name: 'model/anthropic', set: true });
      return json(kept[0]);
    });
    const c = await open('/agents');
    await openForm(c);
    await click(c.querySelector('[data-access="api"]'));
    const field = () => c.querySelector('.agent-form input[type="password"]');
    await type(field(), 'fake-value-0000');
    await click(c.querySelector('.agent-form .key-save'));
    expect(sent(s, 'PUT /secrets/model/anthropic').map((x) => x.body)).toEqual([{ value: 'fake-value-0000' }]);
    expect(field()).toBeNull();
    expect(c.innerHTML).not.toContain('fake-value-0000');
    // The agent is still to be saved, and the focus is on the choice above.
    expect(sent(s, 'PUT /agents/a_b')).toEqual([]);
    expect(document.activeElement).toBe(c.querySelector('[data-access="api"]'));
  });
});

describe('an agent added from a package', () => {
  const PACKED = { kind: 'agent', package: 'builder', title: 'Builder', summary: 'Builds.', version: 1, source: 'builtin', needs: {} };

  const WARNED = { ...BUILDER, id: 'a_new', name: 'Builder 2', mode: 'copy' as const, policy: COPY_LINES, warnings: ['nothing is named old'] };

  it('opens no window; the warning is said there and on the Agents page, which links to its key', async () => {
    const s = service((call) => {
      if (call === 'GET /packages') return json({ packages: [PACKED] });
      if (call === 'GET /integrations') return json({ integrations: [] });
      if (call === 'POST /agents') {
        s.agents = [BUILDER, WARNED];
        return json(WARNED, 201);
      }
      return undefined;
    });
    const c = await open('/packages');
    await click(c.querySelector('[data-package="agent/builder"] .pkg-add'));
    await flushTurns();
    expect(window.location.pathname).toBe('/packages');
    expect(c.querySelector('[role="dialog"]')).toBeNull();
    expect(c.querySelector('.ag-warned')!.textContent).toBe('Builder 2: nothing is named old');
    await back('/agents');
    expect(c.querySelector('.ag-warned')!.textContent).toBe('Builder 2: nothing is named old');
    await click(c.querySelector('[data-agent="a_new"] .row-main, [data-agent="a_new"]'));
    await follow(c.querySelector('.info-panel .key-link'));
    expect(window.location.pathname + window.location.hash).toBe(`/keys#${WARNED.key_id}`);
  });

  it('says the warning though its page was left before the answer, and moves nobody', async () => {
    let answer: (r: Response) => void = () => undefined;
    const s = service((call) => {
      if (call === 'GET /packages') return json({ packages: [PACKED] });
      if (call === 'GET /integrations') return json({ integrations: [] });
      if (call === 'POST /agents') return new Promise<Response>((r) => (answer = r));
      return undefined;
    });
    const c = await open('/packages');
    await click(c.querySelector('[data-package="agent/builder"] .pkg-add'));
    await back('/map');
    s.agents = [BUILDER, WARNED];
    await act(async () => answer(json(WARNED, 201)));
    await flushTurns();
    expect(window.location.pathname).toBe('/map');
    await back('/agents');
    expect(c.querySelector('[role="dialog"]')).toBeNull();
    expect(c.querySelector('.ag-warned')!.textContent).toBe('Builder 2: nothing is named old');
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
