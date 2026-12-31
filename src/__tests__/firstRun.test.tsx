// @vitest-environment jsdom
// The first run, from a fresh install (usage report #303): the New agent
// form before the runner reports, an agent whose access uses no login, the
// shell, and Codex with no list of models yet.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { notReported, ownSignIn } from '../components/SignInDot';
import { Harness, ModelList, RunnerInfo, SavedAgent } from '../types';
import { click, flushTurns, optionsOf, packagesFor, render, selectIn, unmountAll } from './helpers';

afterEach(() => {
  unmountAll();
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

const said = (c: HTMLElement) => c.querySelector('.sign-in-fault')?.textContent;

async function dialog(machines: RunnerInfo[], harnesses: Harness[] = [CLAUDE], edit?: SavedAgent) {
  return render(
    <AgentsDialog loadHarnesses={async () => harnesses} {...packagesFor(harnesses)} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} machines={machines} edit={edit} />,
  );
}

describe('a plan agent before the machine has reported', () => {
  it('says nothing, and gives no sign-in advice, while the machine has no report', async () => {
    const { container } = await dialog([machine({})]);
    await flushTurns(4);
    expect(said(container)).toBeUndefined();
  });

  it('says nothing while the CLI row reads not_reported', async () => {
    const m = machine({ reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: false, login: 'unknown', reason: 'not_reported' }] });
    const { container } = await dialog([m]);
    await flushTurns(4);
    expect(said(container)).toBeUndefined();
  });

  it('gives sign-in advice once a machine reports the tool not signed in', async () => {
    const m = machine({ reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: true, login: 'no' }] });
    const { container } = await dialog([m]);
    await flushTurns(4);
    expect(said(container)).toBe('Log in to Claude Code on mac.');
  });

  it('identifies an offline signed-in machine instead of saying signed in', async () => {
    const m = machine({ online: false, reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: true, login: 'yes' }] });
    const { container } = await dialog([m]);
    await flushTurns(4);
    expect(said(container)).toBe('Bring mac online, or log in to Claude Code on another machine.');
  });

  it('keeps an online machine with an uncheckable login as cannot check', async () => {
    const off = machine({ online: false, harnesses: [{ name: 'claude', found: true, login: 'yes' }] });
    const unknown = machine({ id: 'r2', name: 'linux', reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: true, login: 'unknown', reason: 'no_status_command' }] });
    const { container } = await dialog([off, unknown]);
    await flushTurns(4);
    expect(said(container)).toMatch(/^Can't check Claude Code's login on (mac|linux)\.$/);
  });

  it("gives no login advice when the tool's login can't be checked", async () => {
    const m = machine({ reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: true, login: 'unknown', reason: 'no_status_command' }] });
    const { container } = await dialog([m]);
    await flushTurns(4);
    expect(said(container)).toMatch(/^Can't check Claude Code's login on (mac|linux)\.$/);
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
    await flushTurns(4);
    expect(said(container)).toMatch(/^Can't check Claude Code's login on (mac|linux)\.$/);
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
    await flushTurns(4);
    expect(container.querySelector('.sign-in-fault')).toBeNull();
    expect(container.textContent).not.toContain('Log in to');
  });

  it('shows nothing to sign in to for an OpenCode agent on a key', async () => {
    const agent: SavedAgent = { id: 'oc', name: 'OpenCode', harness: 'opencode', access: 'openrouter' };
    const { container } = await dialog([m], [OPENCODE], agent);
    await flushTurns(4);
    expect(container.querySelector('.sign-in-fault')).toBeNull();
  });
});

describe('the harness of an agent on edit', () => {
  // The shell's one access reaches no model: it runs a command line.
  const SHELL = { name: 'shell', label: 'Shell', found: true, runners: [], access: [{ kind: 'none', label: 'No model', models: [] }] } as unknown as Harness;

  it('does not offer a harness that cannot hold a model, even listed first', async () => {
    const { container } = await dialog([], [SHELL, CLAUDE], { id: 'a1', name: 'Rex', harness: 'claude', access: 'subscription' } as SavedAgent);
    await flushTurns(4);
    expect((await optionsOf(container, 'harness')).map((o) => o[0])).toEqual(['claude']);
    expect(selectIn(container, 'harness')!.value).toBe('claude');
  });
});

describe('Codex with no list of models yet', () => {
  const CODEX = { name: 'codex', label: 'Codex', found: true, runners: [], access: [{ kind: 'subscription', label: 'ChatGPT sign-in', models: [], any_model: true }] } as unknown as Harness;

  it("says an empty model uses Codex's default, not to type an id", async () => {
    const loadModels = vi.fn(async (): Promise<ModelList> => ({ harness: 'codex', access: 'subscription', models: [], source: 'runner' }));
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => [CODEX]} {...packagesFor([CODEX])} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} loadModels={loadModels} />,
    );
    await flushTurns(4);
    // Said in the field's menu, not at rest.
    expect(container.textContent).not.toContain('No list');
    await click(container.querySelector('input[name="model"]'));
    expect(document.querySelector('.menu-none')!.textContent).toBe("No list of Codex's models yet.");
    // Said once, in the placeholder.
    expect((container.querySelector('input[name="model"]') as HTMLInputElement).placeholder).toBe("Codex's default");
    expect(container.textContent).not.toMatch(/default/i);
  });
});
