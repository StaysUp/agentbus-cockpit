// @vitest-environment jsdom
// The first run, from a fresh install (usage report #303): the New agent
// form before the runner reports, an agent whose access uses no login, the
// shell, and Codex with no list of models yet.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { notReported, ownSignIn } from '../components/SignInDot';
import { Harness, ModelList, RunnerInfo, SavedAgent } from '../types';
import { choose, click, flush, render, selectIn, unmountAll } from './helpers';

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const machine = (over: Partial<RunnerInfo>): RunnerInfo => ({
  id: 'r1',
  name: 'mac',
  role: 'runner',
  online: true,
  last_seen: '2026-12-07T10:00:00Z',
  labels: [],
  harnesses: [],
  ...over,
});

const CLAUDE = {
  name: 'claude',
  label: 'Claude Code',
  found: true,
  runners: [],
  access: [{ kind: 'subscription', label: 'Claude subscription', models: [], any_model: true }],
} as unknown as Harness;

const card = (c: HTMLElement) => c.querySelector('.own-signin[data-harness="claude"]');
const statuses = (c: HTMLElement) => [...(card(c)?.querySelectorAll('.cs-status') ?? [])].map((state) => state.textContent);

async function dialog(machines: RunnerInfo[], harnesses: Harness[] = [CLAUDE], edit?: SavedAgent) {
  return render(
    <AgentsDialog loadHarnesses={async () => harnesses} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} machines={machines} edit={edit} />,
  );
}

describe('a plan agent before the machine has reported', () => {
  it('says checking, with no sign-in advice, while the machine has no report', async () => {
    const { container } = await dialog([machine({})]);
    await flush();
    expect(card(container)?.querySelector('.cs-status')?.textContent).toBe('checking');
    expect(card(container)?.getAttribute('data-phase')).toBe('checking');
    expect(card(container)?.textContent).not.toContain('Sign in to');
  });

  it('says checking while the CLI row reads not_reported', async () => {
    const m = machine({ reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: false, login: 'unknown', reason: 'not_reported' }] });
    const { container } = await dialog([m]);
    await flush();
    expect(card(container)?.querySelector('.cs-status')?.textContent).toBe('checking');
    expect(card(container)?.textContent).not.toContain('Sign in to');
  });

  it('gives sign-in advice once a machine reports the tool not signed in', async () => {
    const m = machine({ reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: true, login: 'no' }] });
    const { container } = await dialog([m]);
    await flush();
    expect(card(container)?.querySelector('.cs-status')?.textContent).toBe('not signed in');
    expect(card(container)?.textContent).toContain('Run this in a terminal on mac.');
    expect(card(container)?.querySelector('code')?.textContent).toBe('claude auth login');
  });

  it('keeps reports and sign-in instructions separate for each machine', async () => {
    const installed = machine({ harnesses: [{ name: 'claude', found: true, login: 'yes' }] });
    const missing = machine({ id: 'r2', name: 'build', harnesses: [{ name: 'claude', found: false, reason: 'not_installed' }] });
    const signedOut = machine({ id: 'r3', name: 'dev', harnesses: [{ name: 'claude', found: true, login: 'no' }] });
    const connector = machine({ id: 'r4', name: 'connector', role: 'connector' });
    const { container } = await dialog([installed, missing, signedOut, connector]);
    await flush();
    expect(statuses(container)).toEqual(['signed in', 'not installed', 'not signed in']);
    expect([...card(container)!.querySelectorAll('.cs-name b')].map((name) => name.textContent)).toEqual(['mac', 'build', 'dev']);
    expect(card(container)?.textContent).toContain('Run this in a terminal on dev.');
  });

  it('copies the command and refreshes once when focus and visibility return together', async () => {
    const writeText = vi.fn(async (_command: string) => undefined);
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    const refreshMachines = vi.fn();
    const loadHarnesses = async () => [CLAUDE];
    const signedOut = machine({ harnesses: [{ name: 'claude', found: true, login: 'no' }] });
    const make = (machines: RunnerInfo[]) => (
      <AgentsDialog loadHarnesses={loadHarnesses} createAgent={vi.fn()} updateAgent={vi.fn()}
        onClose={() => undefined} machines={machines} refreshMachines={refreshMachines} />
    );
    const { container, root, unmount } = await render(make([signedOut]));
    await click(card(container)?.querySelector('button'));
    expect(writeText).toHaveBeenCalledExactlyOnceWith('claude auth login');
    expect(card(container)?.querySelector('button')?.textContent).toBe('Copied');

    window.dispatchEvent(new Event('focus'));
    expect(refreshMachines).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    expect(refreshMachines).toHaveBeenCalledTimes(1);

    await act(async () => root.render(make([{ ...signedOut, harnesses: [{ name: 'claude', found: true, login: 'yes' }] }])));
    expect(statuses(container)).toEqual(['signed in']);
    expect(card(container)?.querySelector('code')).toBeNull();
    unmount();
    vi.mocked(performance.now).mockReturnValue(2000);
    window.dispatchEvent(new Event('focus'));
    expect(refreshMachines).toHaveBeenCalledTimes(1);
  });

  it('identifies an offline signed-in machine instead of saying signed in', async () => {
    const m = machine({ online: false, reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: true, login: 'yes' }] });
    const { container } = await dialog([m]);
    await flush();
    expect(card(container)?.querySelector('.cs-status')?.textContent).toBe('machine offline');
    expect(card(container)?.textContent).toContain('Bring mac online');
    expect(card(container)?.getAttribute('data-phase')).toBe('not-signed-in');
  });

  it('keeps an online machine with an uncheckable login as cannot check', async () => {
    const off = machine({ online: false, harnesses: [{ name: 'claude', found: true, login: 'yes' }] });
    const unknown = machine({ id: 'r2', name: 'linux', reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: true, login: 'unknown', reason: 'no_status_command' }] });
    const { container } = await dialog([off, unknown]);
    await flush();
    expect(statuses(container)).toEqual(['machine offline', "can't check"]);
  });

  it("gives no sign-in advice when the tool's sign-in can't be checked", async () => {
    const m = machine({ reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: true, login: 'unknown', reason: 'no_status_command' }] });
    const { container } = await dialog([m]);
    await flush();
    expect(card(container)?.querySelector('.cs-status')?.textContent).toBe("can't check");
    expect(card(container)?.textContent).not.toContain('Sign in to');
  });

  it('decides not reported in one place, from the API', () => {
    expect(notReported(machine({}), undefined)).toBe(true);
    expect(notReported(machine({ reported_at: '2026-12-07T10:00:00Z' }), undefined)).toBe(false);
    expect(notReported(machine({}), { name: 'claude', found: false, login: 'unknown', reason: 'not_reported' })).toBe(true);
    expect(notReported(machine({}), { name: 'claude', found: true, login: 'yes' })).toBe(false);
    // One machine signed in wins over another still checking.
    const own = ownSignIn('claude', [machine({}), machine({ id: 'r2', name: 'box', harnesses: [{ name: 'claude', found: true, login: 'yes' }] })]);
    expect(own).toEqual({ yes: ['box'], no: [], ineligible: [], checking: ['mac'], unknown: [], offline: [] });
  });

  it("does not say checking for an offline machine that never reported", async () => {
    const off = machine({ id: 'r0', name: 'old', online: false });
    const m = machine({ reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: true, login: 'unknown', reason: 'no_status_command' }] });
    expect(ownSignIn('claude', [off, m])?.checking).toEqual([]);
    const { container } = await dialog([off, m]);
    await flush();
    expect(statuses(container)).toEqual(['machine offline', "can't check"]);
  });
});

describe('Antigravity CLI installation', () => {
  it('offers the guide only for a confirmed missing CLI, including on Gemini API key access', async () => {
    const agy: Harness = {
      ...CLAUDE, name: 'agy', label: 'Antigravity', found: false,
      access: [...(CLAUDE.access ?? []), { kind: 'api', label: 'Gemini API key', models: [] }],
    };
    const missing = machine({ harnesses: [{ name: 'agy', found: false, reason: 'not_installed' }] });
    const pending = machine({ id: 'r2', name: 'pending', harnesses: [{ name: 'agy', found: false, reason: 'not_reported' }] });
    const old = machine({ id: 'r3', name: 'old', harnesses: [{ name: 'agy', found: false, reason: 'older_agentbus' }] });
    const loadHarnesses = async () => [agy];
    const make = (machines: RunnerInfo[]) => (
      <AgentsDialog loadHarnesses={loadHarnesses} createAgent={vi.fn()} updateAgent={vi.fn()}
        onClose={() => undefined} machines={machines} />
    );
    const { container, root } = await render(make([missing, pending, old]));
    await flush();
    const setup = container.querySelector('.own-signin')!;
    expect([...setup.querySelectorAll('.cs-status')].map((status) => status.textContent))
      .toEqual(['not installed', 'checking', "can't check"]);
    expect(setup.querySelectorAll('a')).toHaveLength(1);
    expect(setup.querySelector('a')?.href).toBe('https://antigravity.google/docs/getting-started/?tab=cli#download-and-install');
    expect(setup.querySelector('a')?.target).toBe('_blank');
    await choose(container, 'access', 'api');
    expect(setup.querySelectorAll('.cs-status')).toHaveLength(1);
    expect(setup.querySelector('a')?.textContent?.trim()).toBe('Install Antigravity CLI');
    await act(async () => root.render(make([
      { ...missing, harnesses: [{ name: 'agy', found: true, login: 'yes' }] }, pending, old,
    ])));
    expect(container.querySelector('.own-signin')).toBeNull();
    expect(container.textContent).not.toContain('Not installed where AgentBus runs');
  });
});

describe('an agent whose access uses no login', () => {
  // OpenCode's own login is not available: its agents run on a key.
  const OPENCODE = {
    name: 'opencode',
    label: 'OpenCode',
    found: true,
    runners: [],
    access: [
      { kind: 'subscription', label: "OpenCode's own login", disabled: true, models: [] },
      { kind: 'openrouter', label: 'OpenRouter key', models: ['x/y'], any_model: true },
    ],
  } as unknown as Harness;
  const m = machine({ reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'opencode', found: true, login: 'unknown', reason: 'no_status_command' }] });

  it('shows nothing to sign in to for an OpenCode agent saved on its own login, which it cannot use', async () => {
    const agent: SavedAgent = { id: 'oc', name: 'OpenCode', harness: 'opencode', access: 'subscription' };
    const { container } = await dialog([m], [OPENCODE], agent);
    await flush();
    expect(container.querySelector('.own-signin')).toBeNull();
    expect(container.textContent).not.toContain('Sign in to');
  });

  it('shows nothing to sign in to for an OpenCode agent on a key', async () => {
    const agent: SavedAgent = { id: 'oc', name: 'OpenCode', harness: 'opencode', access: 'openrouter' };
    const { container } = await dialog([m], [OPENCODE], agent);
    await flush();
    expect(container.querySelector('.own-signin')).toBeNull();
  });
});

describe('the harness picker', () => {
  // The shell's one access reaches no model: it runs a command line.
  const SHELL = { name: 'shell', label: 'Shell', found: true, runners: [], access: [{ kind: 'none', label: 'No model', models: [] }] } as unknown as Harness;

  it('does not offer a harness that cannot hold a model, even listed first', async () => {
    const { container } = await dialog([], [SHELL, CLAUDE]);
    await flush();
    expect(container.querySelector('[data-harness="shell"]')).toBeNull();
    expect(container.querySelector('[data-harness="claude"]')).not.toBeNull();
    // The new agent starts on the first harness that is an agent.
    expect(container.querySelector('[data-harness="claude"]')?.getAttribute('aria-checked')).toBe('true');
  });
});

describe('Codex with no list of models yet', () => {
  const CODEX = { name: 'codex', label: 'Codex', found: true, runners: [], access: [{ kind: 'subscription', label: 'ChatGPT sign-in', models: [], any_model: true }] } as unknown as Harness;

  it("shows Default and explains when Codex has not reported its models", async () => {
    const loadModels = vi.fn(async (): Promise<ModelList> => ({ harness: 'codex', access: 'subscription', models: [], source: 'runner' }));
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => [CODEX]} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} loadModels={loadModels} />,
    );
    await flush();
    const line = container.querySelector('.ad-models')?.textContent ?? '';
    expect(line).toContain("No list of Codex's models yet.");
    expect(line).not.toContain('Type a model id');
    await click(container.querySelector('.ad-settings-toggle'));
    expect(selectIn(container, 'model')?.textContent).toBe('Default');
  });
});
