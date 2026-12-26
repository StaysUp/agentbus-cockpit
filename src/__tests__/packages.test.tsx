// @vitest-environment jsdom
// Start from a package (DESIGN_packages, framework ed93f97): the New agent
// form lists the agent packages, picking one fills the form, and Create
// sends from {package}, with (the package's inputs) and only the fields the
// person changed. An agent made from one shows "Made from <package> v<N>",
// read-only. No packages route (404) or an empty list hides the field.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { MadeFrom } from '../components/PackagePicker';
import { LiveDataSource } from '../data/LiveDataSource';
import { AgentCreate, AgentPackage, PackageSummary } from '../data/packages';
import { Harness, SavedAgent } from '../types';
import { choose, click, flush, openMore, optionsOf, render, selectIn, unmountAll } from './helpers';

// GET /api/v0/packages?kind=agent, as the framework sends it (api/packages.go
// PackageList / PackageFacts), for its test registry's agents/test_lead.yaml.
const LIST_REPLY = {
  packages: [
    {
      kind: 'agent',
      package: 'test_lead',
      title: 'Test lead',
      summary: 'Leads a test team.',
      version: 3,
      source: 'builtin',
      uses: ['program/start_agent'],
    },
  ],
};

// GET /api/v0/packages/agent/test_lead: packages.Package, whole.
const GET_REPLY = {
  package: 'test_lead',
  kind: 'agent',
  version: 3,
  title: 'Test lead',
  description: 'Leads a test team.\n\nThe rest of the description, which lists leave out.\n',
  inputs: {
    type: 'object',
    properties: {
      harness: { type: 'string', description: 'The harness it runs on.', enum: ['claude', 'codex'] },
      model: { type: 'string' },
    },
    required: ['harness'],
  },
  uses: ['program/start_agent'],
  spec: {
    name: 'Test lead',
    description: 'Leads a test team.\n\nReads a brief, then starts one agent per part of it.\n',
    harness: '$inputs.harness',
    access: 'subscription',
    model: '$inputs.model',
    mode: 'direct',
  },
  source: 'builtin',
};

const sub = (label: string) => ({ kind: 'subscription', label, models: ['opus'], any_model: true });
const HARNESSES = [
  { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [sub('Claude subscription')] },
  { name: 'codex', label: 'Codex', found: true, runners: [], access: [sub('ChatGPT subscription')] },
] as unknown as Harness[];

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

// A live source whose fetch answers the packages routes from the replies
// above (or 404), and records every call.
function live(packages: 'ok' | 'none' | 'empty') {
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      calls.push({ method: init?.method ?? 'GET', url: url.pathname + url.search, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.pathname.startsWith('/api/v0/packages')) {
        if (packages === 'none') return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
        if (url.pathname === '/api/v0/packages') return new Response(JSON.stringify(packages === 'empty' ? { packages: [] } : LIST_REPLY));
        if (url.pathname === '/api/v0/packages/agent/test_lead') return new Response(JSON.stringify(GET_REPLY));
      }
      if (url.pathname === '/api/v0/agents' && init?.method === 'POST')
        return new Response(JSON.stringify({ id: 'ag_new', name: 'Test lead', harness: 'claude', access: 'subscription', mode: 'direct', home: 'person', from: { package: 'test_lead', version: 3 } }), { status: 201 });
      return new Response('{}', { status: 404 });
    })
  );
  return { src: new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' }), calls };
}

async function dialog(src: LiveDataSource, p: { edit?: SavedAgent; createAgent?: (f: AgentCreate) => Promise<SavedAgent> } = {}) {
  const r = await render(
    <AgentsDialog
      loadHarnesses={async () => HARNESSES}
      createAgent={p.createAgent ?? ((f) => src.createAgent(f))}
      updateAgent={vi.fn()}
      onClose={() => undefined}
      edit={p.edit}
      loadPackages={() => src.listAgentPackages()}
      readPackage={(n) => src.getAgentPackage(n)}
    />
  );
  await flush();
  await flush();
  await openMore();
  return r;
}

const submit = async () =>
  act(async () => {
    document.querySelector('.agent-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
const inputValue = (name: string) => (document.querySelector(`.agent-form [name="${name}"]`) as HTMLInputElement | HTMLTextAreaElement).value;
const picked = (key: string) => document.querySelector(`.agent-form [data-${key}][aria-checked="true"]`)?.getAttribute(`data-${key}`);
const posts = (calls: Array<{ method: string; url: string; body?: unknown }>) => calls.filter((c) => c.method === 'POST' && c.url === '/api/v0/agents');

describe('the live source reads packages', () => {
  it('lists agent packages from GET /api/v0/packages?kind=agent', async () => {
    const { src, calls } = live('ok');
    const list: PackageSummary[] = await src.listAgentPackages();
    expect(calls[0]).toMatchObject({ method: 'GET', url: '/api/v0/packages?kind=agent' });
    expect(list).toEqual([
      { kind: 'agent', package: 'test_lead', title: 'Test lead', summary: 'Leads a test team.', version: 3, source: 'builtin', uses: ['program/start_agent'] },
    ]);
  });

  it('a 404 from an older framework is no packages, not an error', async () => {
    const { src } = live('none');
    expect(await src.listAgentPackages()).toEqual([]);
  });

  it('reads one package whole from GET /api/v0/packages/agent/{id}', async () => {
    const { src, calls } = live('ok');
    const p: AgentPackage = await src.getAgentPackage('test_lead');
    expect(calls[0]).toMatchObject({ method: 'GET', url: '/api/v0/packages/agent/test_lead' });
    expect(p.package).toBe('test_lead');
    expect(p.version).toBe(3);
    expect(p.spec).toEqual(GET_REPLY.spec);
    expect(p.inputs?.properties?.harness?.enum).toEqual(['claude', 'codex']);
  });
});

describe('New agent: From', () => {
  it('lists the harnesses, then each package by title, version and summary; the first harness is picked', async () => {
    const { src } = live('ok');
    await dialog(src);
    expect(selectIn(document, 'from')?.textContent).toBe('Claude Code');
    expect(await optionsOf(document, 'from')).toEqual([
      ['harness:claude', 'Claude Code', false],
      ['harness:codex', 'Codex', false],
      ['package:test_lead', 'Test leadLeads a test team.', false],
    ]);
    await act(async () => selectIn(document, 'from')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(document.querySelector('[role="option"][data-value="package:test_lead"] .tag')?.textContent).toBe('v3');
    expect([...document.querySelectorAll('.menu-g')].map((g) => g.textContent)).toEqual(['Harnesses', 'Packages']);
  });

  it('offers the harnesses alone when the packages route answers 404', async () => {
    const { src, calls } = live('none');
    await dialog(src);
    expect(calls.some((c) => c.url === '/api/v0/packages?kind=agent')).toBe(true);
    expect((await optionsOf(document, 'from')).map((o) => o[0])).toEqual(['harness:claude', 'harness:codex']);
    expect(document.querySelector('.agent-form .form-error, .agent-form .notice')).toBeNull();
    expect(document.querySelector('.agent-form input[name="name"]')).not.toBeNull();
  });

  it('offers the harnesses alone when the list is empty', async () => {
    const { src, calls } = live('empty');
    await dialog(src);
    expect(calls.some((c) => c.url === '/api/v0/packages?kind=agent')).toBe(true);
    expect((await optionsOf(document, 'from')).map((o) => o[0])).toEqual(['harness:claude', 'harness:codex']);
  });

  it('starting on a harness sends its own body, with no from', async () => {
    const { src, calls } = live('ok');
    await dialog(src);
    expect(selectIn(document, 'from')?.textContent).toBe('Claude Code');
    await submit();
    expect(posts(calls)).toHaveLength(1);
    expect(posts(calls)[0].body).toEqual({ name: 'Claude Code', harness: 'claude', access: 'subscription', mode: 'direct', home: 'person' });
  });
});

describe('New agent from a package', () => {
  it('picking one fills the form from the package', async () => {
    const { src } = live('ok');
    await dialog(src);
    await choose(document, 'from', 'package:test_lead');
    await flush();
    expect(inputValue('name')).toBe('Test lead');
    expect(inputValue('description')).toContain('Leads a test team.');
    expect(picked('mode')).toBe('direct');
    expect(picked('harness')).toBe('claude');
    expect(picked('access')).toBe('subscription');
  });

  it('Create sends from and the inputs only, when nothing was changed', async () => {
    const { src, calls } = live('ok');
    await dialog(src);
    await choose(document, 'from', 'package:test_lead');
    await flush();
    await submit();
    expect(posts(calls)).toHaveLength(1);
    expect(posts(calls)[0].body).toEqual({ from: { package: 'test_lead' }, with: { harness: 'claude' }, home: 'person' });
  });

  it('overrides a package input default when a harness switch clears the model', async () => {
    const { src, calls } = live('ok');
    const pkg = await src.getAgentPackage('test_lead');
    pkg.inputs!.properties!.model.default = 'sonnet';
    vi.spyOn(src, 'getAgentPackage').mockResolvedValue(pkg);
    await dialog(src);
    await choose(document, 'from', 'package:test_lead');
    expect(inputValue('model')).toBe('sonnet');
    await click(document.querySelector('.agent-form [data-harness="codex"]'));
    expect(inputValue('model')).toBe('');
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'test_lead' }, with: { harness: 'codex' }, model: '', home: 'person' });
  });

  it('a field the person changes is sent over the package’s; an input goes in with', async () => {
    const { src, calls } = live('ok');
    await dialog(src);
    await choose(document, 'from', 'package:test_lead');
    await flush();
    const name = document.querySelector('.agent-form input[name="name"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Lead two');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (document.querySelector('.agent-form [data-mode="copy"]') as HTMLElement).click());
    await act(async () => (document.querySelector('.agent-form [data-harness="codex"]') as HTMLElement).click());
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'test_lead' }, with: { harness: 'codex' }, name: 'Lead two', mode: 'copy', home: 'person' });
  });

  it('a multi-line role, edited by the person, is sent with its line breaks', async () => {
    const { src, calls } = live('ok');
    await dialog(src);
    await choose(document, 'from', 'package:test_lead');
    await flush();
    const box = document.querySelector('.agent-form [name="description"]') as HTMLTextAreaElement;
    expect(box.tagName).toBe('TEXTAREA');
    expect(box.value).toBe(GET_REPLY.spec.description);
    const role = 'Leads a test team.\n\nReads a brief, then starts two agents.';
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value')!.set!.call(box, role);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'test_lead' }, with: { harness: 'claude' }, description: role, home: 'person' });
  });

  it('the description is held to 16384 bytes, not characters, and says what is left only when it is close', async () => {
    const { src, calls } = live('ok');
    await dialog(src);
    const box = document.querySelector('.agent-form [name="description"]') as HTMLTextAreaElement;
    const type = (text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text);
        box.dispatchEvent(new Event('input', { bubbles: true }));
      });
    const left = () => box.closest('.nd-field')!.querySelector('[role="status"]')?.textContent;
    await type('a'.repeat(8192));
    expect(left()).toBeUndefined();
    // Half the limit in characters, one letter over it in bytes.
    await type('я'.repeat(8193));
    expect(left()).toBe('2 bytes too long');
    await submit();
    expect(posts(calls)).toHaveLength(0);
    expect(document.querySelector('.agents-dialog')?.textContent).toContain('The description is 2 bytes too long.');
    // At the limit; the line break at the end is not sent, so not counted.
    const fits = 'я'.repeat(8192);
    await type(`${fits}\n`);
    expect(left()).toBe('0 bytes left');
    await submit();
    expect(posts(calls)).toHaveLength(1);
    expect(posts(calls)[0].body).toMatchObject({ description: fits });
  });

  it('picking a package keeps the Setup the person chose, and Create sends it', async () => {
    const { src, calls } = live('ok');
    await dialog(src);
    await act(async () => (document.querySelector('.agent-form [data-home="agent"]') as HTMLElement).click());
    await choose(document, 'from', 'package:test_lead');
    await flush();
    expect(picked('home')).toBe('agent');
    await submit();
    expect(posts(calls)[0].body).toEqual({ from: { package: 'test_lead' }, with: { harness: 'claude' }, home: 'agent' });
  });

  it('back to a harness sends no from', async () => {
    const { src, calls } = live('ok');
    await dialog(src);
    await choose(document, 'from', 'package:test_lead');
    await flush();
    await choose(document, 'from', 'harness:claude');
    await flush();
    expect(inputValue('name')).toBe('Claude Code');
    await submit();
    expect(posts(calls)[0].body).toEqual({ name: 'Claude Code', harness: 'claude', access: 'subscription', mode: 'direct', home: 'person' });
  });

  it('holds Create while a newly picked package is still loading, so it never submits the harness alone or the previous package', async () => {
    const reviewerPkg: AgentPackage = {
      ...GET_REPLY,
      package: 'test_reviewer',
      title: 'Test reviewer',
      spec: { ...GET_REPLY.spec, name: 'Test reviewer' },
    };
    const list: PackageSummary[] = [
      LIST_REPLY.packages[0],
      { kind: 'agent', package: 'test_reviewer', title: 'Test reviewer', summary: 'Reviews changes.', version: 1 },
    ];
    let resolveReviewer!: (p: AgentPackage) => void;
    const createAgent = vi.fn(
      async (): Promise<SavedAgent> => ({ id: 'ag_new', name: 'Test reviewer', harness: 'claude', access: 'subscription', mode: 'direct', home: 'person' })
    );
    await render(
      <AgentsDialog
        loadHarnesses={async () => HARNESSES}
        createAgent={createAgent}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        loadPackages={async () => list}
        readPackage={(n) =>
          n === 'test_lead'
            ? Promise.resolve(GET_REPLY)
            : new Promise<AgentPackage>((resolve) => {
                resolveReviewer = resolve;
              })
        }
      />
    );
    await flush();
    await flush();

    // Load package A first, then pick package B while its read is still in flight.
    await choose(document, 'from', 'package:test_lead');
    await flush();
    expect(inputValue('name')).toBe('Test lead');

    await choose(document, 'from', 'package:test_reviewer');
    const saveBtn = () => document.querySelector<HTMLButtonElement>('.agent-form .ad-save')!;
    expect(saveBtn().disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('.dlg-cancel')!.disabled).toBe(false);
    await submit();
    expect(createAgent).not.toHaveBeenCalled();

    // Once B finishes loading, Create re-enables and sends B (never A).
    await act(async () => {
      resolveReviewer(reviewerPkg);
    });
    await flush();
    expect(saveBtn().disabled).toBe(false);
    expect(inputValue('name')).toBe('Test reviewer');
    await submit();
    expect(createAgent).toHaveBeenCalledTimes(1);
    expect(createAgent).toHaveBeenCalledWith({ from: { package: 'test_reviewer' }, with: { harness: 'claude' }, home: 'person' });
  });

  it('picking a harness while a package read is in flight re-enables Create and drops the late reply', async () => {
    let resolveLead!: (p: AgentPackage) => void;
    const createAgent = vi.fn(
      async (): Promise<SavedAgent> => ({ id: 'ag_new', name: 'Claude Code', harness: 'claude', access: 'subscription', mode: 'direct', home: 'person' })
    );
    await render(
      <AgentsDialog
        loadHarnesses={async () => HARNESSES}
        createAgent={createAgent}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        loadPackages={async () => LIST_REPLY.packages}
        readPackage={() =>
          new Promise<AgentPackage>((resolve) => {
            resolveLead = resolve;
          })
        }
      />
    );
    await flush();
    await flush();

    await choose(document, 'from', 'package:test_lead');
    const saveBtn = () => document.querySelector<HTMLButtonElement>('.agent-form .ad-save')!;
    expect(saveBtn().disabled).toBe(true);
    await submit();
    expect(createAgent).not.toHaveBeenCalled();

    // Going back to a harness cancels the pending pick and lets Create run immediately.
    await choose(document, 'from', 'harness:claude');
    expect(saveBtn().disabled).toBe(false);

    // Late resolution of the superseded read must not overwrite it or disable Create.
    await act(async () => {
      resolveLead(GET_REPLY);
    });
    await flush();
    expect(saveBtn().disabled).toBe(false);
    expect(inputValue('name')).toBe('Claude Code');
    await submit();
    expect(createAgent).toHaveBeenCalledWith({ name: 'Claude Code', harness: 'claude', access: 'subscription', mode: 'direct', home: 'person' });
  });

  it('a superseded package read settling first keeps Create held until the newest read finishes or fails', async () => {
    const list: PackageSummary[] = [
      { kind: 'agent', package: 'pkg_a', version: 1 },
      { kind: 'agent', package: 'pkg_b', version: 1 },
    ];
    let resolveA!: (p: AgentPackage) => void;
    let rejectB!: (e: Error) => void;
    const createAgent = vi.fn(
      async (): Promise<SavedAgent> => ({ id: 'ag_new', name: 'Claude Code', harness: 'claude', access: 'subscription', mode: 'direct', home: 'person' })
    );
    await render(
      <AgentsDialog
        loadHarnesses={async () => HARNESSES}
        createAgent={createAgent}
        updateAgent={vi.fn()}
        onClose={() => undefined}
        loadPackages={async () => list}
        readPackage={(n) =>
          n === 'pkg_a'
            ? new Promise<AgentPackage>((resolve) => {
                resolveA = resolve;
              })
            : new Promise<AgentPackage>((_resolve, reject) => {
                rejectB = reject;
              })
        }
      />
    );
    await flush();
    await flush();

    const saveBtn = () => document.querySelector<HTMLButtonElement>('.agent-form .ad-save')!;
    await choose(document, 'from', 'package:pkg_a');
    expect(saveBtn().disabled).toBe(true);
    await choose(document, 'from', 'package:pkg_b');
    expect(saveBtn().disabled).toBe(true);

    // Stale pkg_a resolves first: Create must stay disabled while pkg_b is still loading.
    await act(async () => {
      resolveA({ ...GET_REPLY, package: 'pkg_a' });
    });
    await flush();
    expect(saveBtn().disabled).toBe(true);
    await submit();
    expect(createAgent).not.toHaveBeenCalled();

    // pkg_b rejects: its error shows and Create re-enables for the form on screen.
    await act(async () => {
      rejectB(new Error('package not found'));
    });
    await flush();
    expect(document.querySelector('.ad-from-field .form-error')?.textContent).toBe('package not found');
    expect(saveBtn().disabled).toBe(false);
    await submit();
    expect(createAgent).toHaveBeenCalledTimes(1);
    expect(createAgent).toHaveBeenCalledWith({ name: 'Claude Code', harness: 'claude', access: 'subscription', mode: 'direct', home: 'person' });
  });
});

describe('an agent made from a package', () => {
  const made: SavedAgent = { id: 'ag_l', name: 'Test lead', harness: 'claude', access: 'subscription', mode: 'direct', from: { package: 'test_lead', version: 3 } };

  it('shows "Made from <package> v<N>", read-only, on its view, and an edit never sends from back', async () => {
    const { src } = live('ok');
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
    expect(selectIn(document, 'from')).toBeNull();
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
