// @vitest-environment jsdom
// A new agent is made from a package (issue 392): the form opens on Claude's, shows
// its inputs, then the agent's own fields filled from it. Create sends from or file,
// with (the package's inputs) and only the fields the person changed. The replies are
// AgentBus 0.7.8's, cut to what the form reads.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { MadeFrom } from '../components/PackagePicker';
import { LiveDataSource } from '../data/LiveDataSource';
import { AgentPackage, PackageSummary } from '../data/packages';
import { PackagesPage } from '../components/PackagesPage';
import { ApiKey, ApiKeysApi } from '../data/apiKeys';
import { DataSource, Harness, SavedAgent } from '../types';
import { choose, click, fieldNames, flush, flushTurns, optionsOf, render, selectIn, unmountAll, until } from './helpers';

const LINUX = 'No connected machine has Linux. Connect a Linux machine.';
const BOX = { forbid: [{ action: 'permissions', except: ['box'] }] };
const lister = (name: string, title: string, summary: string, version: number, needs: object) => ({ kind: 'agent', package: name, title, summary, version, source: 'builtin', needs });
// GET /api/v0/packages?kind=agent.
const LIST_REPLY = {
  packages: [
    lister('agy', 'Antigravity', 'A general agent on the Antigravity CLI, with no special role.', 3, {
      runner: [{ os: 'linux', how: 'Antigravity agents run on Linux.', short: 'Connect a Linux machine', met: false }],
      runner_why: LINUX,
      policy: BOX,
    }),
    lister('builder', 'Builder', 'Builds one scoped piece of work.', 6, { policy: { forbid: [{ action: 'delete' }, ...BOX.forbid] } }),
    lister('claude', 'Claude', 'A general agent on Claude Code, with no special role.', 3, { policy: BOX }),
    lister('writer', 'Writer', 'Writes in one tone.', 1, {}),
  ],
};
const HARNESS_INPUT = { type: 'string', description: 'The program it runs on.', enum: ['claude', 'codex'], default: 'claude' };
// GET /api/v0/packages/agent/{name}.
const whole = (name: string, more: object) => ({ kind: 'agent', package: name, version: 3, source: 'builtin', ...more });
const WRITER_INPUTS = {
  type: 'object',
  properties: {
    tone: { type: 'string', description: 'How it writes.', enum: ['calm', 'loud'] },
    model: { type: 'string', description: 'The model it writes with.', default: 'sonnet' },
  },
  required: ['tone'],
};
const PACKAGES: Record<string, object> = {
  agy: whole('agy', { title: 'Antigravity', needs: { policy: BOX }, spec: { access: 'subscription', harness: 'agy', mode: 'direct', name: 'agy' } }),
  builder: whole('builder', {
    title: 'Builder',
    description: 'Builds one scoped piece of work.\n\nGive it one item.\n',
    inputs: { type: 'object', properties: { harness: HARNESS_INPUT } },
    needs: { policy: { forbid: [{ action: 'delete' }, ...BOX.forbid] } },
    spec: { access: 'subscription', description: 'Builds one scoped piece of work.\n\nBuild what was asked.\n', harness: '$inputs.harness', mode: 'direct', name: 'Builder' },
  }),
  claude: whole('claude', { title: 'Claude', description: 'A general agent on Claude Code, with no special role.\n', needs: { policy: BOX }, spec: { access: 'subscription', harness: 'claude', mode: 'direct', name: 'claude' } }),
  writer: whole('writer', { title: 'Writer', inputs: WRITER_INPUTS, spec: { access: 'subscription', harness: 'claude', mode: 'direct', name: 'Writer', model: '$inputs.model', description: '$inputs.tone' } }),
};

const sub = (label: string) => ({ kind: 'subscription', label, models: ['opus'], any_model: true });
const or = { kind: 'openrouter', label: 'OpenRouter key', models: ['x/first'], any_model: true };
const HARNESSES = [
  { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [sub('Claude subscription'), or] },
  { name: 'codex', label: 'Codex', found: true, runners: [], access: [sub('ChatGPT subscription')] },
  { name: 'agy', label: 'Antigravity', found: true, runners: [], access: [sub('Antigravity login')] },
] as unknown as Harness[];

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

type Call = { method: string; url: string; body?: unknown };
// A live source whose fetch answers from the replies above, and records every call.
// over: another answer for a call.
function live(over: (call: string, body?: string) => Response | Promise<Response> | undefined = () => undefined) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      const method = init?.method ?? 'GET';
      const text = init?.body === undefined ? undefined : String(init.body);
      const at = url.pathname.replace('/api/v0', '');
      calls.push({ method, url: url.pathname + url.search, body: text === undefined ? undefined : at === '/packages/check' ? text : JSON.parse(text) });
      const own = over(`${method} ${at}`, text);
      if (own) return own;
      if (at === '/packages') return Response.json(LIST_REPLY);
      const one = /^\/packages\/agent\/(\w+)$/.exec(at)?.[1];
      if (one && PACKAGES[one]) return Response.json(PACKAGES[one]);
      if (at === '/agents' && method === 'POST') return Response.json({ id: 'ag_new', name: 'claude', harness: 'claude', access: 'subscription' }, { status: 201 });
      return Response.json({ error: 'not found' }, { status: 404 });
    }),
  );
  return { src: new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' }), calls };
}

const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', policy: {}, version: 1, inherits: [] };
const KEYS = { list: async () => [ROOT], me: async () => ROOT, create: vi.fn(), update: vi.fn(), made: vi.fn(), revoke: vi.fn() } as unknown as ApiKeysApi;

async function dialog(src: LiveDataSource, p: { agents?: SavedAgent[]; onClose?: () => void } = {}) {
  const r = await render(
    <AgentsDialog
      loadHarnesses={async () => HARNESSES}
      createAgent={(f) => src.createAgent(f)}
      updateAgent={vi.fn()}
      onClose={p.onClose ?? (() => undefined)}
      agents={p.agents}
      keys={KEYS}
      loadPackages={() => src.listAgentPackages()}
      readPackage={(n) => src.getAgentPackage(n)}
      checkPackage={(f) => src.checkAgentPackage(f)}
    />
  );
  await flushTurns(4);
  return r;
}

const submit = async () => {
  await act(async () => {
    document.querySelector('.agent-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flushTurns(2);
};
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(`.agent-form ${sel}`);
const saveBtn = () => q<HTMLButtonElement>('.ad-save')!;
const type = (name: string, text: string) =>
  act(async () => {
    const el = q<HTMLInputElement>(`[name="${name}"]`)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const inputValue = (name: string) => (document.querySelector(`.agent-form [name="${name}"]`) as HTMLInputElement | HTMLTextAreaElement).value;
const posts = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.url === '/api/v0/agents');

describe('the live source reads packages', () => {
  it('lists agent packages from GET /api/v0/packages?kind=agent, with why no machine will do', async () => {
    const { src, calls } = live();
    const list: PackageSummary[] = await src.listAgentPackages();
    expect(calls[0]).toMatchObject({ method: 'GET', url: '/api/v0/packages?kind=agent' });
    expect(list.map((p) => [p.package, p.title, p.version, p.runnerWhy])).toEqual([['agy', 'Antigravity', 3, LINUX], ['builder', 'Builder', 6, undefined], ['claude', 'Claude', 3, undefined], ['writer', 'Writer', 1, undefined]]);
  });

  it('reads one package whole from GET /api/v0/packages/agent/{id}', async () => {
    const { src, calls } = live();
    const p: AgentPackage = await src.getAgentPackage('builder');
    expect(calls[0]).toMatchObject({ method: 'GET', url: '/api/v0/packages/agent/builder' });
    expect([p.package, p.version, p.spec.harness]).toEqual(['builder', 3, '$inputs.harness']);
    expect(p.inputs?.properties?.harness).toEqual(HARNESS_INPUT);
  });
});

describe('New agent: Package', () => {
  it('offers a file and each package by title, version and summary, no tool, and opens on Claude', async () => {
    await dialog(live().src);
    expect(selectIn(document, 'package')?.textContent).toBe('Claude');
    expect(await optionsOf(document, 'package')).toEqual([
      ['file:', 'A file', false],
      ['agy', 'AntigravityA general agent on the Antigravity CLI, with no special role.', false],
      ['builder', 'BuilderBuilds one scoped piece of work.', false],
      ['claude', 'ClaudeA general agent on Claude Code, with no special role.', false],
      ['writer', 'WriterWrites in one tone.', false],
    ]);
    await click(selectIn(document, 'package'));
    expect(document.querySelector('[role="option"][data-value="agy"] .tag')?.textContent).toBe('v3');
    expect(q('[name="harness"], [data-harness], [name="from"]')).toBeNull();
    expect(fieldNames()).toEqual(['Package', 'Name', 'Access', 'Model (optional)', 'Description (optional)', 'Setup', 'Its key may']);
  });

  it('Create with nothing touched sends the package alone', async () => {
    const { src, calls } = live();
    await dialog(src);
    expect([inputValue('name'), inputValue('model'), inputValue('description')]).toEqual(['claude', '', '']);
    await submit();
    expect(posts(calls).map((c) => c.body)).toEqual([{ from: { package: 'claude' } }]);
  });

  it('a name a saved agent has is not suggested, and the free one is sent: the service takes no name twice', async () => {
    const { src, calls } = live();
    await dialog(src, { agents: [{ name: 'claude' } as SavedAgent] });
    expect(inputValue('name')).toBe('claude 2');
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'claude' }, name: 'claude 2' });
  });

  it('with no list, the service’s words show and nothing makes an agent without a package', async () => {
    const { src, calls } = live((call) => (call === 'GET /packages' ? Response.json({ error: 'no packages here' }, { status: 404 }) : undefined));
    await dialog(src);
    expect(q('.ad-from-field .form-error')?.textContent).toBe('no packages here');
    expect(q('.loading')).toBeNull();
    expect(saveBtn().disabled).toBe(true);
    await submit();
    expect(posts(calls)).toEqual([]);
  });
});

describe('the inputs of a package', () => {
  it('show under it, each with its description, its default and its values, then the fields filled from it', async () => {
    await dialog(live().src);
    expect(q('[name^="input-"]')).toBeNull();
    await choose(document, 'package', 'writer');
    const [tone, model] = [q('[name="input-tone"]')!, q<HTMLInputElement>('[name="input-model"]')!];
    expect([tone.getAttribute('aria-description'), tone.textContent]).toEqual(['How it writes.', 'How it writes.']);
    expect((await optionsOf(document, 'input-tone')).map((o) => o[0])).toEqual(['calm', 'loud']);
    expect([model.getAttribute('aria-description'), model.placeholder, model.value]).toEqual(['The model it writes with.', 'sonnet', '']);
    expect([...document.querySelectorAll('.agent-form .ad-set [name]')].map((x) => x.getAttribute('name')).slice(0, 4)).toEqual(['package', 'input-tone', 'input-model', 'name']);
    expect([inputValue('name'), inputValue('model')]).toEqual(['Writer', 'sonnet']);
  });

  it('go in with, and a field that follows one is not sent', async () => {
    const { src, calls } = live();
    await dialog(src);
    await choose(document, 'package', 'writer');
    await choose(document, 'input-tone', 'loud');
    await type('input-model', 'opus');
    expect([inputValue('model'), inputValue('description')]).toEqual(['opus', 'loud']);
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'writer' }, with: { tone: 'loud', model: 'opus' } });
  });

  it('a required one left out is the service’s to refuse, in its words', async () => {
    const said = 'with.tone: is required by package writer';
    const onClose = vi.fn();
    const { src, calls } = live((call) => (call === 'POST /agents' ? Response.json({ error: said }, { status: 400 }) : undefined));
    await dialog(src, { onClose });
    await choose(document, 'package', 'writer');
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'writer' } });
    expect(q('.nd-foot .form-error')?.textContent).toBe(said);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('the harness of one decides what Access and Model offer', async () => {
    const { src, calls } = live();
    await dialog(src);
    await choose(document, 'package', 'builder');
    expect(q('[data-access="openrouter"]')).not.toBeNull();
    await choose(document, 'input-harness', 'codex');
    expect(q('[data-access]')).toBeNull();
    expect(q<HTMLInputElement>('[name="model"]')!.placeholder).toBe("Codex's default");
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'builder' }, with: { harness: 'codex' } });
  });
});

describe('the fields of a new agent', () => {
  it('only the ones the person changed are sent, over the package’s', async () => {
    const { src, calls } = live();
    await dialog(src);
    await choose(document, 'package', 'builder');
    await type('name', 'Lead two');
    await type('description', 'Builds.\n\nTwo things.');
    await click(q('[data-access="openrouter"]'));
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'builder' }, name: 'Lead two', description: 'Builds.\n\nTwo things.', access: 'openrouter', model: 'x/first' });
  });

  it('one emptied is sent empty, over the package’s', async () => {
    const { src, calls } = live();
    await dialog(src);
    await choose(document, 'package', 'writer');
    await choose(document, 'input-tone', 'calm');
    await type('model', '');
    await type('description', '');
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'writer' }, with: { tone: 'calm' }, model: '', description: '' });
  });

  it('one typed over and put back is not sent', async () => {
    const { src, calls } = live();
    await dialog(src);
    await type('name', 'x');
    await type('name', 'claude');
    await type('model', 'opus');
    await type('model', '');
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'claude' } });
  });

  it('an access put back to the package’s own is not kept over the next package’s', async () => {
    const routed = whole('routed', { title: 'Routed', spec: { access: 'openrouter', harness: 'claude', mode: 'direct', name: 'Routed', model: 'x/routed' } });
    const { src, calls } = live((call) => {
      if (call === 'GET /packages') return Response.json({ packages: [...LIST_REPLY.packages, lister('routed', 'Routed', 'Uses OpenRouter.', 1, {})] });
      return call === 'GET /packages/agent/routed' ? Response.json(routed) : undefined;
    });
    await dialog(src);
    await click(q('[data-access="openrouter"]'));
    await click(q('[data-access="subscription"]'));
    await choose(document, 'package', 'routed');
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'routed' } });
  });

  it('the description is held to 16384 bytes, not characters, and says what is left only when it is close', async () => {
    const { src, calls } = live();
    await dialog(src);
    const box = document.querySelector('.agent-form [name="description"]') as HTMLTextAreaElement;
    const left = () => box.closest('.nd-field')!.querySelector('[role="status"]')?.textContent;
    await type('description', 'a'.repeat(8192));
    expect(left()).toBeUndefined();
    // Half the limit in characters, one letter over it in bytes.
    await type('description', 'я'.repeat(8193));
    expect(left()).toBe('2 bytes too long');
    await submit();
    expect(posts(calls)).toHaveLength(0);
    expect(document.querySelector('.agents-dialog')?.textContent).toContain('The description is 2 bytes too long.');
    // At the limit; the line break at the end is not sent, so not counted.
    const fits = 'я'.repeat(8192);
    await type('description', `${fits}\n`);
    expect(left()).toBe('0 bytes left');
    await submit();
    expect(posts(calls)).toHaveLength(1);
    expect(posts(calls)[0].body).toMatchObject({ description: fits });
  });

});

describe("the key's lines of a new agent", () => {
  const off = () => [...document.querySelectorAll('[name^="may-"][aria-checked="false"]')].map((x) => x.getAttribute('name')!.slice(4));

  it("are the package's until the person changes them, and then are sent whole", async () => {
    const { src, calls } = live();
    await dialog(src);
    expect(off()).toEqual(['permissions']);
    await click(q('[data-view="lines"]'));
    expect(JSON.parse(inputValue('lines'))).toEqual(BOX);
    await click(q('[data-view="switches"]'));
    await choose(document, 'package', 'builder');
    expect(off().sort()).toEqual(['delete', 'permissions']);
    await click(q('[name="may-send"]'));
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'builder' }, policy: { forbid: [{ action: 'delete' }, { action: 'permissions', except: ['box'] }, { action: 'send' }] } });
  });

  it('all given back are sent as no lines, which is not the same as sending none', async () => {
    const { src, calls } = live();
    await dialog(src);
    await click(q('[data-view="lines"]'));
    await type('lines', '{}');
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'claude' }, policy: {} });
  });
});

describe('what a package needs of a machine', () => {
  it('is said in the service’s words when no machine has it, and Create goes on', async () => {
    const { src, calls } = live();
    await dialog(src);
    expect(q('.runner-why')).toBeNull();
    await choose(document, 'package', 'agy');
    expect(q('.ad-from-field .runner-why')?.textContent).toBe(LINUX);
    expect(saveBtn().disabled).toBe(false);
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'agy' } });
  });

  it('is not said by an older AgentBus, so the form says nothing of it', async () => {
    const { src } = live((call) => (call === 'GET /packages' ? Response.json({ packages: LIST_REPLY.packages.map(({ needs: _, ...p }) => p) }) : undefined));
    await dialog(src);
    await choose(document, 'package', 'agy');
    expect(q('.ad-from-field .form-warn')).toBeNull();
  });
});

describe('a package file', () => {
  const FILE = 'package: mine\nkind: agent\nversion: 1\n';
  const mine = (more: object = {}) => ({ ...whole('mine', { title: 'Mine', inputs: WRITER_INPUTS, needs: { policy: { forbid: [{ action: 'send' }] } }, spec: { name: 'Mine', harness: 'claude', access: 'subscription', mode: 'direct', description: '$inputs.tone' } }), ...more });
  const checks = (calls: Call[]) => calls.filter((c) => c.url === '/api/v0/packages/check').map((c) => c.body);
  const answers = (reply: object, status = 200) => live((call) => (call === 'POST /packages/check' ? Response.json(reply, { status }) : undefined));

  it('is pasted and checked, then fills the form, and goes as file with no from', async () => {
    const { src, calls } = answers({ valid: true, package: mine() });
    await dialog(src);
    await choose(document, 'package', 'file:');
    // Nothing stands for the file yet: no field, and nothing to create.
    expect([q('[name="name"]'), saveBtn().textContent, saveBtn().disabled]).toEqual([null, 'Check', true]);
    await type('file', FILE);
    await submit();
    expect(checks(calls)).toEqual([FILE]);
    expect(posts(calls)).toEqual([]);
    expect([inputValue('name'), saveBtn().textContent]).toEqual(['Mine', 'Create agent']);
    expect(q('[name="may-send"]')!.getAttribute('aria-checked')).toBe('false');
    await choose(document, 'input-tone', 'calm');
    await submit();
    expect(posts(calls).map((c) => c.body)).toEqual([{ file: FILE, with: { tone: 'calm' } }]);
  });

  it('is picked from the disk', async () => {
    const { src, calls } = answers({ valid: true, package: mine() });
    await dialog(src);
    await choose(document, 'package', 'file:');
    const input = q<HTMLInputElement>('input[accept=".yaml,.yml,.json"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([FILE], 'mine.yaml')] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    await until(() => inputValue('file') === FILE, 'the text of the file');
    await submit();
    expect(checks(calls)).toEqual([FILE]);
  });

  it.each([
    ['a refusal', { valid: false, field: 'spec.harness', error: 'spec.harness: harness must be claude, codex, agy or opencode' }, 200, 'spec.harness: harness must be claude, codex, agy or opencode'],
    ['a failed check', { error: 'the body is over 64 KiB' }, 413, 'the body is over 64 KiB'],
    ['a package of another kind', { valid: true, package: { ...mine(), kind: 'tool' } }, 200, 'kind: tool makes no agent'],
  ])('%s shows as it is, by the file, and makes nothing', async (_what, reply, status, words) => {
    const { src, calls } = answers(reply, status);
    await dialog(src);
    await choose(document, 'package', 'file:');
    await type('file', FILE);
    await submit();
    expect(q('textarea[name="file"]')!.closest('.nd-field')!.querySelector('.form-error')?.textContent).toBe(words);
    expect([q('[name="name"]'), saveBtn().textContent]).toEqual([null, 'Check']);
    expect(posts(calls)).toEqual([]);
    await type('file', `${FILE}#`);
    expect(q('.form-error')).toBeNull();
  });

  it('changed after its check is checked again, and keeps what was typed for the inputs it still takes', async () => {
    let now = mine();
    const { src, calls } = live((call) => (call === 'POST /packages/check' ? Response.json({ valid: true, package: now }) : undefined));
    await dialog(src);
    await choose(document, 'package', 'file:');
    await type('file', FILE);
    await submit();
    await choose(document, 'input-tone', 'calm');
    await type('input-model', 'opus');
    await type('file', `${FILE}#`);
    expect([q('[name="name"]'), saveBtn().textContent]).toEqual([null, 'Check']);
    now = mine({ inputs: { ...WRITER_INPUTS, properties: { ...WRITER_INPUTS.properties, tone: { ...WRITER_INPUTS.properties.tone, enum: ['loud'] } } } });
    await submit();
    await submit();
    expect(posts(calls)[0].body).toEqual({ file: `${FILE}#`, with: { model: 'opus' } });
  });

  it('drops what was typed for an input it no longer has, also when the input comes back', async () => {
    let now = mine();
    const { src, calls } = live((call) => (call === 'POST /packages/check' ? Response.json({ valid: true, package: now }) : undefined));
    await dialog(src);
    await choose(document, 'package', 'file:');
    await type('file', FILE);
    await submit();
    await type('input-model', 'opus');
    now = mine({ inputs: { type: 'object', properties: { tone: WRITER_INPUTS.properties.tone } } });
    await type('file', `${FILE}#`);
    await submit();
    now = mine();
    await type('file', `${FILE}##`);
    await submit();
    await submit();
    expect(posts(calls)[0].body).toEqual({ file: `${FILE}##` });
  });

  it('and back to a listed package sends no file', async () => {
    const { src, calls } = answers({ valid: true, package: mine() });
    await dialog(src);
    await choose(document, 'package', 'file:');
    await type('file', FILE);
    await submit();
    await choose(document, 'package', 'claude');
    expect(q('textarea[name="file"]')).toBeNull();
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'claude' } });
  });
});

describe('a package on its way', () => {
  // Each read of a package waits for the test.
  const held = () => {
    const wait: Record<string, (r: Response) => void> = {};
    const l = live((call) => {
      const name = /^GET \/packages\/agent\/(\w+)$/.exec(call)?.[1];
      return name && name !== 'claude' ? new Promise<Response>((go) => (wait[name] = go)) : undefined;
    });
    const answer = async (name: string, r = Response.json(PACKAGES[name])) => {
      await act(async () => wait[name](r));
      await flushTurns(2);
    };
    return { ...l, answer };
  };

  it('does not take the place of a file picked before the list came', async () => {
    let list: (r: Response) => void = () => undefined;
    const { src, calls } = live((call) => (call === 'GET /packages' ? new Promise<Response>((go) => (list = go)) : undefined));
    await dialog(src);
    await choose(document, 'package', 'file:');
    await type('file', 'package: mine');
    await act(async () => list(Response.json(LIST_REPLY)));
    await flushTurns(4);
    expect(inputValue('file')).toBe('package: mine');
    expect(calls.some((c) => c.url === '/api/v0/packages/agent/claude')).toBe(false);
  });

  it('holds Create until it is read, and never sends the one before', async () => {
    const { src, calls, answer } = held();
    await dialog(src);
    await choose(document, 'package', 'builder');
    expect(saveBtn().disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('.dlg-cancel')!.disabled).toBe(false);
    await submit();
    expect(posts(calls)).toEqual([]);
    await answer('builder');
    expect([saveBtn().disabled, inputValue('name')]).toEqual([false, 'Builder']);
    await submit();
    expect(posts(calls).map((c) => c.body)).toEqual([{ from: { package: 'builder' } }]);
  });

  it('is dropped when another is picked, and a read that fails leaves the form on what it shows', async () => {
    const { src, calls, answer } = held();
    await dialog(src);
    await choose(document, 'package', 'builder');
    await choose(document, 'package', 'writer');
    await answer('builder');
    expect([saveBtn().disabled, inputValue('name')]).toEqual([true, 'claude']);
    await answer('writer', Response.json({ error: 'package not found' }, { status: 404 }));
    expect(q('.ad-from-field .form-error')?.textContent).toBe('package not found');
    expect([saveBtn().disabled, selectIn(document, 'package')!.textContent]).toEqual([false, 'Claude']);
    await submit();
    expect(posts(calls).map((c) => c.body)).toEqual([{ from: { package: 'claude' } }]);
  });
});

describe('the Packages page', () => {
  it('Add sends the package alone, and an agent made from a file of the same name does not count as added', async () => {
    const saved = (from: object) => ({ id: 'ag_1', name: 'x', harness: 'claude', access: 'subscription', from }) as SavedAgent;
    const { src, calls } = live((call) =>
      call === 'GET /agents' ? Response.json({ agents: [saved({ package: 'claude', version: 1, source: 'file' }), saved({ package: 'writer', version: 1 })] }) : call === 'GET /integrations' ? Response.json({ integrations: [] }) : undefined);
    window.history.replaceState(null, '', '/packages');
    await render(<PackagesPage nav={{}} source={src as unknown as DataSource} onAgent={vi.fn()} />);
    await flushTurns(4);
    const add = (name: string) => document.querySelector(`[data-package="agent/${name}"] .pkg-add`);
    expect(add('writer')).toBeNull();
    await click(add('claude'));
    await flushTurns(2);
    expect(posts(calls).map((c) => c.body)).toEqual([{ from: { package: 'claude' } }]);
    window.history.replaceState(null, '', '/');
  });
});

describe('an agent made from a package', () => {
  const made: SavedAgent = { id: 'ag_l', name: 'Test lead', harness: 'claude', access: 'subscription', mode: 'direct', from: { package: 'test_lead', version: 3 } };

  it('shows "Made from <package> v<N>", read-only, on its view, and an edit never sends from back', async () => {
    const { src } = live();
    const updateAgent = vi.fn(async (_id: string, _f: unknown) => made);
    await render(
      <AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={updateAgent} onClose={() => undefined} edit={made}
        loadPackages={() => src.listAgentPackages()} readPackage={(n) => src.getAgentPackage(n)} />
    );
    await flush();
    const line = document.querySelector('.agent-form .ad-from');
    expect(line?.textContent).toBe('Made from test_lead v3');
    expect(line?.querySelector('input, button, select, textarea')).toBeNull();
    // Where it came from is fixed; its harness can still change.
    expect(selectIn(document, 'package')).toBeNull();
    expect(document.querySelectorAll('.agent-form [data-harness]')).toHaveLength(2);
    await submit();
    expect(updateAgent).toHaveBeenCalledTimes(1);
    expect(updateAgent.mock.calls[0][1]).not.toHaveProperty('from');
  });

  it('the agents list keeps from as the API sends it, and an agent without one shows no line', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ agents: [made, { ...made, id: 'ag_p', from: undefined }] }))));
    const src = new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' });
    const [a, b] = await src.listAgents();
    expect(a.from).toEqual({ package: 'test_lead', version: 3 });
    const r = await render(<MadeFrom agent={b} />);
    expect(r.container.textContent).toBe('');
    const r2 = await render(<MadeFrom agent={a} />);
    expect(r2.container.textContent).toBe('Made from test_lead v3');
  });
});
