// @vitest-environment jsdom
// A sign-in dot on each saved agent, and beside the picker near Send: green
// when it can run, yellow when it cannot yet. An agent on a plan reads its
// tool's own sign-in from what the machines report; one on a key reads the
// secrets. A click opens Machines for a plan, Models for a key.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AgentsDialog } from '../components/AgentsDialog';
import { loginOf, signInOf } from '../components/SignInDot';
import { CockpitEvent, DataSource, Harness, RunnerInfo, SavedAgent, SecretStatus, SubscriptionList } from '../types';
import { click, ev, flush, flushTurns, liveReplay, packagesFor, render, unmountAll, until } from './helpers';

const SAVED: SavedAgent[] = [
  { id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' },
  { id: 'codex', name: 'Codex', harness: 'codex', access: 'subscription' },
  { id: 'or', name: 'Router', harness: 'claude', access: 'openrouter', key_env: 'OPENROUTER_API_KEY' },
];

// Since 0.6.11 the list says nothing of a connection: a plan's sign-in is
// on its machine.
const SUBS: SubscriptionList = {
  subscriptions: [{ harness: 'claude' }, { harness: 'codex' }] as SubscriptionList['subscriptions'],
};

// One machine: Claude Code signed in there, Codex installed but not.
const MACHINES: RunnerInfo[] = [
  {
    id: 'r1',
    name: 'mac',
    role: 'runner',
    online: true,
    last_seen: '2026-12-06T10:00:00Z',
    labels: [],
    harnesses: [
      { name: 'claude', found: true, login: 'yes' },
      { name: 'codex', found: true, login: 'no' },
    ],
  },
];

// One finished turn on codex, so the picker starts on Codex.
function events(): CockpitEvent[] {
  return [
    ev({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'hi', agent: 'codex', agent_id: 'codex', folder: '/w' }),
    ev({ session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'x1', model: 'gpt-x' }),
    ev({ session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'ok', stop_reason: 'end_turn' }),
    ev({ session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
  ];
}

// No secret set.
const NONE: SecretStatus[] = [];
const OR_SET: SecretStatus[] = [{ name: 'model/openrouter', set: true, version: '1' }];

function source(secrets: SecretStatus[] = NONE, agents: () => SavedAgent[] = () => SAVED) {
  const base = liveReplay(events());
  const resumable = <T extends { resumable?: boolean }>(list: T[]) => list.map((s) => ({ ...s, resumable: true }));
  const listSubscriptions = vi.fn(async () => SUBS);
  const listSecrets = vi.fn(async () => secrets);
  const src: DataSource = {
    ...base.source,
    getSessions: async () => resumable(await base.source.getSessions()),
    subscribe: (cb, snap) => base.source.subscribe!(cb, (list, c) => snap?.(resumable(list), c)),
    listAgents: async () => agents(),
    sendMessage: vi.fn(async (id: string) => ({ session: id, turn: 'Tnext', state: 'working' as const })),
    listSubscriptions,
    listSecrets,
    putSecret: vi.fn(),
    removeSecret: vi.fn(),
    listRunners: async () => MACHINES,
  };
  return { src, listSubscriptions, listSecrets };
}


const rowDot = (c: HTMLElement, id: string) => c.querySelector(`#agents [data-agent="${id}"]  [data-state]`) as HTMLElement | null;
// The session's agent's dot, beside its name in the conversation's header.
const sendDot = (c: HTMLElement) => c.querySelector('#c-head .c-agent [data-state]') as HTMLElement | null;

afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
});

describe('signInOf', () => {
  const claude = SAVED[0];
  const router = SAVED[2];
  it('is green when a machine reports the tool signed in, and names it', () => {
    expect(signInOf(claude, NONE, MACHINES)).toEqual({ ok: true, title: 'Claude Code is logged in on mac' });
  });
  it('does not mark a plan agent ready when its signed-in machine is offline', () => {
    expect(signInOf(claude, NONE, [{ ...MACHINES[0], online: false }])).toEqual({
      ok: false,
      title: 'Claude Code has no online logged-in machine; mac is offline',
    });
  });
  it('uses an online signed-out machine over an offline signed-in one', () => {
    const machines = [
      { ...MACHINES[0], online: false },
      { ...MACHINES[0], id: 'r2', name: 'linux', harnesses: [{ name: 'claude', found: true, login: 'no' }] },
    ];
    expect(signInOf(claude, NONE, machines)).toEqual({ ok: false, title: 'Claude Code is not logged in on linux' });
  });
  it('keeps an online machine with an uncheckable login unknown', () => {
    const machines = [
      { ...MACHINES[0], online: false },
      { ...MACHINES[0], id: 'r2', name: 'linux', harnesses: [{ name: 'claude', found: true, login: 'unknown', reason: 'no_status_command' }] },
    ];
    expect(signInOf(claude, NONE, machines)).toBeUndefined();
  });
  it('is yellow when the machines report the tool not signed in, and never says connect', () => {
    const no = signInOf(SAVED[1], NONE, MACHINES);
    expect(no).toEqual({ ok: false, title: 'Codex is not logged in on mac' });
    expect(no!.title).not.toMatch(/connect/i);
  });
  it('shows nothing for a plan agent until the machines are read, when there are none, or none reports', () => {
    expect(signInOf(claude, NONE, undefined)).toBeUndefined();
    expect(signInOf(claude, NONE, null)).toBeUndefined();
    expect(signInOf(claude, NONE, [])).toBeUndefined();
    const unknown = [{ ...MACHINES[0], harnesses: [{ name: 'claude', found: true, login: 'unknown' }] }];
    expect(signInOf(claude, NONE, unknown)).toBeUndefined();
  });
  it('is green for an OpenRouter agent with its key set in Models, and asks to set again one that cannot be used', () => {
    expect(signInOf(router, NONE)).toEqual({ ok: false, title: 'OpenRouter key is not set: add it in Models' });
    expect(signInOf(router, OR_SET)).toEqual({ ok: true, title: 'OpenRouter key is set' });
    expect(signInOf(router, [{ name: 'model/openrouter', set: true, unusable: true }])).toEqual({
      ok: false,
      title: 'OpenRouter key cannot be used: set it again in Models',
    });
    // Another secret is not its key.
    expect(signInOf(router, [{ name: 'model/anthropic', set: true }])?.ok).toBe(false);
    expect(signInOf(router, undefined)).toBeUndefined();
    expect(signInOf(router, null)).toBeUndefined();
  });
  it('shows an api agent from its vendor key in Models', () => {
    const api = { ...claude, access: 'api' };
    expect(signInOf(api, NONE)).toEqual({ ok: false, title: 'Anthropic API key is not set: add it in Models' });
    expect(signInOf(api, [{ name: 'model/anthropic', set: true }])).toEqual({ ok: true, title: 'Anthropic API key is set' });
    expect(signInOf(api, undefined)).toBeUndefined();
  });
});

describe('the sign-in dot in the cockpit', () => {
  it('shows an offline signed-in machine as unavailable in the agent list', async () => {
    const { src } = source();
    src.listRunners = async () => [{ ...MACHINES[0], online: false }];
    const r = await render(<App dataSource={src} />);
    await until(() => rowDot(r.container, 'claude') !== null, 'the dot');
    expect(rowDot(r.container, 'claude')).not.toBeNull();
    expect(rowDot(r.container, 'claude')?.getAttribute('title')).toBe('Claude Code has no online logged-in machine; mac is offline');
  });

  it('marks only an agent that cannot run, with why', async () => {
    const { src } = source();
    const r = await render(<App dataSource={src} />);
    await until(() => rowDot(r.container, 'codex') !== null, 'the status');
    expect(rowDot(r.container, 'claude')).toBeNull();
    const no = rowDot(r.container, 'codex')!;
    expect(no.getAttribute('title')).toBe('Codex is not logged in on mac');
    expect(no.getAttribute('aria-label')).toBe('Codex is not logged in on mac');
    expect(rowDot(r.container, 'or')).not.toBeNull();
    // No Connect button on agents.
    expect([...r.container.querySelectorAll('#agents button')].some((b) => /connect/i.test(b.textContent ?? ''))).toBe(false);
  });

  it('says nothing of an OpenRouter agent when its key is set in Models', async () => {
    const { src } = source(OR_SET);
    const r = await render(<App dataSource={src} />);
    await until(() => rowDot(r.container, 'codex') !== null, 'the status');
    expect(rowDot(r.container, 'or')).toBeNull();
  });

  it('opens Models when clicked, without picking the agent', async () => {
    const { src, listSecrets } = source();
    const r = await render(<App dataSource={src} />);
    await until(() => rowDot(r.container, 'codex') !== null, 'the dots');
    const reads = listSecrets.mock.calls.length;
    await click(rowDot(r.container, 'or'));
    await flush();
    // An OpenRouter agent's status opens Models, where its key is set.
    expect(window.location.pathname).toBe('/models');
    expect(r.container.querySelector('#page[aria-label="Models"]')).not.toBeNull();
    // Back on the cockpit, the secrets are read again.
    await act(async () => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await until(() => rowDot(r.container, 'codex') !== null, 'the cockpit again');
    expect(listSecrets.mock.calls.length).toBeGreaterThan(reads);
    expect(r.container.querySelector('#agents [data-agent="or"]')!.classList.contains('on')).toBe(false);
  });

  it('reads the secrets again on coming back, so a key set in Models shows', async () => {
    let secrets: SecretStatus[] = NONE;
    const { src } = source();
    src.listSecrets = async () => secrets;
    const r = await render(<App dataSource={src} />);
    await until(() => rowDot(r.container, 'or') !== null, 'the dot');
    expect(rowDot(r.container, 'or')).not.toBeNull();
    await click(rowDot(r.container, 'or'));
    await flush();
    expect(window.location.pathname).toBe('/models');
    // The key is now set in Models: the secrets read says so.
    secrets = OR_SET;
    await act(async () => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await until(() => rowDot(r.container, 'codex') !== null && rowDot(r.container, 'or') === null, 'the status going');
    // And removed: the read says so, and the status is back.
    await click(r.container.querySelector('.side-links a[href="/models"]'));
    await flush();
    secrets = NONE;
    await act(async () => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await until(() => rowDot(r.container, 'or') !== null, 'the status coming back');
  });

  it('shows the session’s agent’s dot beside its name in the header', async () => {
    const { src } = source();
    // A plan agent's dot opens Machines, where each machine's login is.
    const r = await render(<App dataSource={src} />);
    await until(() => sendDot(r.container) !== null, 'the send-box dot');
    expect(sendDot(r.container)).not.toBeNull();
    expect(sendDot(r.container)!.getAttribute('title')).toBe('Codex is not logged in on mac');
    expect(r.container.querySelector('#c-reply .c-agent [data-state]')).toBeNull();
    await click(sendDot(r.container));
    await flush();
    expect(window.location.pathname).toBe('/machines');
  });
});

describe('the sign-in of a plan agent in its form', () => {
  // agy runs there, but nothing reads its sign-in yet: the runner has no
  // status command for it.
  const AGY: RunnerInfo[] = [
    { id: 'r1', name: 'mac', role: 'runner', online: true, last_seen: '2026-12-06T10:00:00Z', labels: [], harnesses: [{ name: 'agy', found: true }] },
  ];
  const harnesses = [
    { name: 'agy', label: 'Antigravity', found: true, runners: [], access: [{ kind: 'subscription', label: 'Google plan', models: [], any_model: true }] },
  ] as unknown as Harness[];

  it("says can't check when no machine reports the login of one that uses the tool's own", async () => {
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => harnesses} {...packagesFor(harnesses)} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} machines={AGY}
        edit={{ id: 'a_1', name: 'Old', harness: 'agy', access: 'subscription', mode: 'direct', home: 'person' }} />,
    );
    await flushTurns(4);
    expect(container.querySelector('.sign-in-fault')?.textContent).toBe("Can't check Antigravity's login on mac.");
  });
});

describe('a model key saved in the agent form', () => {
  it('is followed by a fresh read, so an older one that lands late does not undo it', async () => {
    const { src, listSecrets } = source();
    const harness = { name: 'claude', label: 'Claude Code', found: true, access: [{ kind: 'subscription', label: 'Subscription', models: [], any_model: true }, { kind: 'api', label: 'API key', models: [], any_model: true, key_name: 'anthropic' }] };
    const saved = { name: 'model/anthropic', set: true, version: '1' };
    const { loadPackages, readPackage } = packagesFor([harness as Harness]);
    Object.assign(src, { getHarnesses: async () => [harness], listAgentPackages: loadPackages, getAgentPackage: readPackage, createAgent: vi.fn(), updateAgent: vi.fn(), putSecret: vi.fn(async () => saved) });
    window.history.replaceState(null, '', '/agents');
    const r = await render(<App dataSource={src} />);
    await until(() => !!r.container.querySelector('.new-agent, .pg-new, .colhead button'), 'the Agents page');
    // The read the form starts is slow, and began before the key was saved.
    let late!: (s: SecretStatus[]) => void;
    listSecrets.mockImplementationOnce(() => new Promise((ok) => (late = ok)));
    await click([...r.container.querySelectorAll('button')].find((b) => /New$/.test(b.textContent ?? ''))!);
    await until(() => !!document.querySelector('.agent-form [data-access="api"]'), 'the form');
    await click(document.querySelector('.agent-form [data-access="api"]'));
    listSecrets.mockImplementation(async () => [saved]);
    const box = document.querySelector<HTMLInputElement>('.agent-form input[type="password"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'fake-value-0000');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(document.querySelector('.agent-form .key-save'));
    await flush();
    await act(async () => late([]));
    await flush();
    expect(document.querySelector('.agent-form [data-access="api"]')!.getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('.agent-form input[type="password"]')).toBeNull();
  });
});

it('a login the service does not say is unknown, whatever signed_in says', () => {
  const of = (signed_in: boolean) => ({ name: 'claude', found: true, signed_in });
  expect([of(true), of(false)].map(loginOf)).toEqual(['unknown', 'unknown']);
  expect(signInOf(SAVED[0], NONE, [{ ...MACHINES[0], harnesses: [of(false)] }])).toBeUndefined();
  expect(loginOf({ ...of(false), login: 'yes' })).toBe('yes');
});
