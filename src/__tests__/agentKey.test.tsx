// @vitest-environment jsdom
// An agent's key in its form (0.7.5): one row that says what it holds, four
// switches and the lines themselves. A new agent's policy is sent only when it
// is narrowed, over the lines it would get anyway; an edit sends back every line
// it did not change. A service whose keys hold no lines shows none of it.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { ApiKey, ApiKeysApi, COPY_LINES, KeyPolicy, linesNow, narrowed, samePolicy, withNarrow, withNoBox } from '../data/apiKeys';
import { AgentPackage } from '../data/packages';
import { Harness, SavedAgent } from '../types';
import { choose, click, flushTurns, openMore, render, unmountAll } from './helpers';

const HARNESSES: Harness[] = [{ name: 'claude', label: 'Claude Code', found: true, signed_in: true, access: [{ kind: 'subscription', label: 'Subscription', models: ['opus'] }] } as Harness];
const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', policy: {}, version: 1, inherits: [] };
const SIGNIN: ApiKey = { id: 'key_00000000000000ee', name: 'cockpit, Chrome, Dec 22', policy: {}, version: 1, made_by: ROOT.id, inherits: [ROOT.id], signin: true };
const OWN: ApiKey = { id: 'key_00000000000000dd', name: 'Writer', policy: { forbid: [{ action: 'send' }] }, version: 2, made_by: ROOT.id, inherits: [ROOT.id], agent: 'a_0123456789abcdef' };
const WRITER = { id: 'a_0123456789abcdef', name: 'Writer', harness: 'claude', access: 'subscription', key_id: OWN.id } as SavedAgent;

const PKG_LINES: KeyPolicy = { allow: [{ action: 'read' }, { action: 'write' }], forbid: [{ action: 'permissions', except: ['createAgent'] }] };
const PKG: AgentPackage = { kind: 'agent', package: 'lead', version: 1, spec: { name: 'Lead', harness: 'claude', access: 'subscription', mode: 'copy', description: 'Leads.' }, needs: { policy: PKG_LINES } };

function keys(own: Partial<ApiKey> = {}, offered = true) {
  const held = { ...OWN, ...own };
  return {
    offered: async () => offered,
    list: vi.fn(async (): Promise<ApiKey[]> => [ROOT, SIGNIN, held]),
    me: async () => SIGNIN,
    create: vi.fn(),
    update: vi.fn(async (_id: string, version: number, policy: KeyPolicy): Promise<ApiKey> => ({ ...held, version: version + 1, policy })),
    made: vi.fn(),
    revoke: vi.fn(),
  } satisfies ApiKeysApi;
}

async function form(api: ApiKeysApi, edit?: SavedAgent, pkg = PKG) {
  const create = vi.fn(async (f: object) => ({ ...f, id: 'a_new' }) as SavedAgent);
  const put = vi.fn(async (_id: string, f: object) => ({ ...WRITER, ...f }) as SavedAgent);
  const onClose = vi.fn();
  const onChanged = vi.fn();
  const { container: c } = await render(
    <AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={create} updateAgent={put} onClose={onClose} onChanged={onChanged} edit={edit} keys={api}
      loadPackages={async () => [pkg]} readPackage={async () => pkg} />,
  );
  await flushTurns();
  const q = (sel: string) => c.querySelector(sel);
  return {
    c, create, put, onClose, onChanged,
    line: () => q('.agent-key .row-line')?.textContent,
    open: () => click(q('.agent-key .act-edit')),
    flip: (level: string) => click(q(`[name="may-not-${level}"]`)),
    on: () => [...c.querySelectorAll('[name^="may-not-"][aria-checked="true"]')].map((x) => x.getAttribute('name')!.slice(8)),
    text: () => q('.agent-key [name="lines"]') as HTMLTextAreaElement,
    type: (value: string) =>
      act(async () => {
        const box = q('.agent-key [name="lines"]')!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, value);
        box.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    // A press of a field behind More.
    press: async (sel: string) => {
      await openMore(c);
      await click(q(sel));
    },
    save: async () => {
      await act(async () => (q('form.agent-form') as HTMLFormElement).requestSubmit());
      await flushTurns();
    },
  };
}
const sentPolicy = (f: { create: ReturnType<typeof vi.fn> }) => (f.create.mock.calls[0][0] as { policy?: KeyPolicy }).policy;

afterEach(() => unmountAll());

describe("a new agent's key", () => {
  it('sends no policy while nothing is narrowed: Direct, Copy, a package, no box, and a switch put back', async () => {
    const plain = await form(keys());
    expect(plain.line()).toBe('The same as the key above it, first key.');
    await plain.save();
    const copy = await form(keys());
    await copy.press('[data-mode="copy"]');
    expect(copy.line()).toBe('May not change permissions or apply workspace.');
    await copy.save();
    const pack = await form(keys());
    await choose(pack.c, 'from', 'package:lead');
    expect(pack.line()).toBe('Allows only: read and write. May not change permissions (except create agent).');
    await pack.save();
    const box = await form(keys());
    await box.press('[name="box"]');
    await box.save();
    const back = await form(keys());
    await back.open();
    await back.flip('send');
    await back.flip('send');
    await back.save();
    for (const f of [plain, copy, pack, box, back]) {
      expect(f.create).toHaveBeenCalledTimes(1);
      expect(f.create.mock.calls[0][0]).not.toHaveProperty('policy');
    }
  });

  it('sends the lines of a narrowed Direct agent', async () => {
    const f = await form(keys());
    await f.open();
    for (const l of ['permissions', 'send', 'delete', 'write']) await f.flip(l);
    expect(f.line()).toBe('May not change permissions, send, delete or write.');
    await f.save();
    expect(sentPolicy(f)).toEqual({ forbid: [{ action: 'permissions' }, { action: 'send' }, { action: 'delete' }, { action: 'write' }] });
  });

  it('keeps both Copy lines on a narrowed Copy agent, whichever was set first', async () => {
    for (const first of ['mode', 'switch']) {
      const f = await form(keys());
      await f.open();
      if (first === 'mode') await f.press('[data-mode="copy"]');
      await f.flip('send');
      if (first === 'switch') await f.press('[data-mode="copy"]');
      await f.save();
      expect(sentPolicy(f)).toEqual({ forbid: [...COPY_LINES, { action: 'send' }] });
      unmountAll();
    }
  });

  it("keeps a package's lines on a narrowed one, whichever was set first, and never adds Copy's", async () => {
    for (const first of ['package', 'switch']) {
      const f = await form(keys());
      await f.open();
      if (first === 'package') await choose(f.c, 'from', 'package:lead');
      await f.flip('send');
      if (first === 'switch') await choose(f.c, 'from', 'package:lead');
      await f.save();
      expect(sentPolicy(f)).toEqual({ allow: PKG_LINES.allow, forbid: [...PKG_LINES.forbid!, { action: 'send' }] });
      unmountAll();
    }
  });

  it("gives a Copy agent from a package that lists no lines Copy's two", async () => {
    const f = await form(keys(), undefined, { ...PKG, needs: undefined });
    await choose(f.c, 'from', 'package:lead');
    expect(f.line()).toBe('May not change permissions or apply workspace.');
    await f.open();
    await f.flip('write');
    await f.save();
    expect(sentPolicy(f)).toEqual({ forbid: [...COPY_LINES, { action: 'write' }] });
  });

  it('keeps except box on the permissions line of one with no box, and follows the box off and on', async () => {
    const f = await form(keys());
    await f.open();
    await f.press('[name="box"]');
    await f.flip('permissions');
    expect(f.on()).toEqual(['permissions']);
    expect(f.line()).toBe('May not change permissions (except box).');
    await click(f.c.querySelector('[name="box"]'));
    expect(f.line()).toBe('May not change permissions.');
    await click(f.c.querySelector('[name="box"]'));
    await f.save();
    expect(sentPolicy(f)).toEqual({ forbid: [{ action: 'permissions', except: ['box'] }] });
    expect(f.create.mock.calls[0][0]).toMatchObject({ box: 'none', mode: 'direct' });
  });

  it("sends a package's own permissions line with box skipped, for one with no box", async () => {
    const f = await form(keys(), undefined, { ...PKG, spec: { ...PKG.spec, mode: 'direct' } });
    await choose(f.c, 'from', 'package:lead');
    await f.press('[name="box"]');
    await f.save();
    expect(sentPolicy(f)).toEqual({ allow: PKG_LINES.allow, forbid: [{ action: 'permissions', except: ['createAgent', 'box'] }] });
  });

  it('starts Edit lines from the lines it would get, so taking one out is a choice', async () => {
    const f = await form(keys());
    await f.press('[data-mode="copy"]');
    await f.open();
    await click(f.c.querySelector('.key-lines'));
    expect(JSON.parse(f.text().value)).toEqual({ forbid: COPY_LINES });
    await f.type('{"forbid": [{"action": "permissions"}]}');
    await f.save();
    expect(sentPolicy(f)).toEqual({ forbid: [{ action: 'permissions' }] });
  });

  it('sends nothing while the lines are not JSON, and says why with the row closed', async () => {
    const f = await form(keys());
    await f.open();
    await click(f.c.querySelector('.key-lines'));
    await f.type('{"forbid": [');
    expect((f.c.querySelector('[name="may-not-send"]') as HTMLButtonElement).disabled).toBe(true);
    await f.open();
    expect(f.line()).toBe('This is not JSON yet.');
    await f.save();
    expect(f.create).not.toHaveBeenCalled();
    expect(f.c.querySelector('.form-error')!.textContent).toBe('This is not JSON yet.');
  });

  it('shows no row where the keys hold no lines', async () => {
    const f = await form(keys({}, false), WRITER);
    expect(f.c.querySelector('.agent-key')).toBeNull();
  });
});

describe("the key of an agent on edit", () => {
  const HELD: KeyPolicy = {
    allow: [{ action: 'read' }, { action: 'write' }, { action: 'send', on: 'Integration::slack' }],
    forbid: [{ action: 'startTurn', on: 'Agent::Boss' }, { action: 'send' }, { action: 'delete', on: 'Session::s1' }, { action: 'permissions', except: ['createAgent'] }],
  };

  it('shows its own lines, with a switch on only for its bare line', async () => {
    const f = await form(keys({ policy: HELD }), WRITER);
    expect(f.line()).toContain('May not start turn on agent Boss, send, delete on session s1');
    await f.open();
    expect(f.on()).toEqual(['send']);
  });

  it('sends back every line it did not change, with the version it read, before the agent', async () => {
    const api = keys({ policy: HELD, version: 7 });
    const f = await form(api, WRITER);
    await f.open();
    await f.flip('send');
    await f.flip('delete');
    await f.save();
    expect(api.update).toHaveBeenCalledWith(OWN.id, 7, { allow: HELD.allow, forbid: [HELD.forbid![0], HELD.forbid![2], HELD.forbid![3], { action: 'delete' }] });
    expect(f.put).toHaveBeenCalledTimes(1);
    expect(f.put.mock.calls[0][1]).not.toHaveProperty('policy');
    expect(api.update.mock.invocationCallOrder[0]).toBeLessThan(f.put.mock.invocationCallOrder[0]);
  });

  it('leaves the key alone when its lines are as they were', async () => {
    const api = keys({ policy: HELD });
    const f = await form(api, WRITER);
    await f.save();
    expect(api.update).not.toHaveBeenCalled();
    expect(f.put).toHaveBeenCalledTimes(1);
  });

  it('rewrites its permissions line as the box goes off and on, and that line alone', async () => {
    const api = keys({ policy: { forbid: [{ action: 'permissions' }, { action: 'send' }] } });
    const f = await form(api, { ...WRITER, mode: 'direct' });
    await f.press('[name="box"]');
    await f.save();
    expect(api.update).toHaveBeenCalledWith(OWN.id, 2, { forbid: [{ action: 'permissions', except: ['box'] }, { action: 'send' }] });
    unmountAll();
    const off = keys({ policy: { forbid: [{ action: 'permissions', except: ['box'] }] } });
    const g = await form(off, { ...WRITER, mode: 'direct', box: 'none' });
    await g.press('[name="box"]');
    await g.save();
    expect(off.update).toHaveBeenCalledWith(OWN.id, 2, { forbid: [{ action: 'permissions' }] });
  });

  it('a refused change of the key sends nothing else', async () => {
    const api = keys();
    api.update.mockRejectedValueOnce(new Error('only the key itself, or a key above it, changes its policy'));
    const f = await form(api, WRITER);
    await f.open();
    await f.flip('write');
    await f.save();
    expect(f.put).not.toHaveBeenCalled();
    expect(f.c.querySelector('.form-error')!.textContent).toContain('only the key itself');
    expect(f.on()).toEqual(['send', 'write']);
  });

  it('a 409 shows the lines now in force, keeps what was set, and the next save keeps both', async () => {
    const api = keys();
    api.update.mockRejectedValueOnce(Object.assign(new Error('changed'), { stale: { words: "the key's policy changed since that version: read it again", version: 5 } }));
    const f = await form(api, WRITER);
    await f.open();
    await f.flip('send');
    await f.flip('write');
    api.list.mockResolvedValue([ROOT, SIGNIN, { ...OWN, version: 5, policy: { forbid: [{ action: 'send' }, { action: 'delete' }] } }]);
    await f.save();
    expect(f.put).not.toHaveBeenCalled();
    expect(f.c.querySelector('.key-stale')!.textContent).toContain('version 5: Keeps everything the keys above it allow. May not send or delete.');
    // Send was taken off here, Delete was added elsewhere.
    expect(f.on()).toEqual(['delete', 'write']);
    await f.save();
    expect(api.update).toHaveBeenLastCalledWith(OWN.id, 5, { forbid: [{ action: 'delete' }, { action: 'write' }] });
    expect(f.put).toHaveBeenCalledTimes(1);
  });

  it('a save of the agent that fails after the key does not send the key again', async () => {
    const api = keys();
    const f = await form(api, WRITER);
    f.put.mockRejectedValueOnce(new Error('an agent named "Writer" already exists'));
    await f.open();
    await f.flip('write');
    await f.save();
    expect(f.onClose).not.toHaveBeenCalled();
    await f.save();
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(f.put).toHaveBeenCalledTimes(2);
    expect(f.onClose).toHaveBeenCalledTimes(1);
  });

  it("hands on the service's warnings of the new lines", async () => {
    const api = keys();
    api.update.mockResolvedValueOnce({ ...OWN, version: 3, policy: {}, warnings: ['forbid[0].on: no agent is named "X" yet'] });
    const f = await form(api, WRITER);
    await f.open();
    await f.flip('send');
    await f.save();
    expect(f.onChanged.mock.calls[0][0].warnings).toEqual(['forbid[0].on: no agent is named "X" yet']);
  });

  it('lines that cannot be read allow nothing, and no switch widens them', async () => {
    const f = await form(keys({ policy: undefined }), WRITER);
    expect(f.line()).toBe('Its lines cannot be read, so it allows nothing.');
    expect(f.c.querySelector('.agent-key .act-edit')).toBeNull();
  });
});

describe('More', () => {
  it('is closed on a new agent, opens and folds, and opens by itself on a field not at its default', async () => {
    const f = await form(keys());
    const more = () => f.c.querySelector('.ad-more');
    expect(f.c.querySelector('[name="description"]')).toBeNull();
    await click(more());
    expect(more()!.textContent).toBe('Less');
    await click(more());
    expect(f.c.querySelector('[name="description"]')).toBeNull();
    // A set value is never folded away.
    await f.press('[data-home="agent"]');
    expect(more()).toBeNull();
    for (const set of [{ description: 'Writes' }, { mode: 'copy' as const }, { box: 'none' as const }, { home: 'agent' as const }]) {
      unmountAll();
      const e = await form(keys(), { ...WRITER, mode: 'direct', ...set });
      expect(e.c.querySelector('[name="description"]'), JSON.stringify(set)).not.toBeNull();
    }
    unmountAll();
    const plain = await form(keys(), { ...WRITER, mode: 'direct' });
    expect(plain.c.querySelector('[name="description"]')).toBeNull();
  });

  it('stays folded over what a package filled, until the person changes it', async () => {
    const f = await form(keys());
    await choose(f.c, 'from', 'package:lead');
    expect(f.c.querySelector('[name="description"]')).toBeNull();
    await f.press('[data-mode="direct"]');
    expect(f.c.querySelector('.ad-more')).toBeNull();
  });

  it('never hides a sign-in that is wrong', async () => {
    const machines = [{ id: 'r1', name: 'mac', machine: 'm1', online: true, reported_at: '2026-12-07T10:00:00Z', harnesses: [{ name: 'claude', found: true, login: 'no' }] }] as never;
    const { container: c } = await render(<AgentsDialog loadHarnesses={async () => HARNESSES.map((h) => ({ ...h, access: [{ ...h.access![0], uses_login: true }] }))} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} machines={machines} />);
    await flushTurns();
    expect(c.querySelector('[name="description"]')).toBeNull();
    expect(c.querySelector('.sign-in-row')!.textContent).toContain('Sign in to Claude Code on mac.');
  });
});

describe('the lines, by themselves', () => {
  it('a switch adds and removes its bare line and no other', () => {
    const p: KeyPolicy = { allow: [], forbid: [{ action: 'send', on: 'Integration::slack' }, { action: 'permissions', except: ['box'] }] };
    expect(narrowed(p, 'send')).toBe(false);
    expect(narrowed(p, 'permissions')).toBe(true);
    const more = withNarrow(p, 'send', true, false);
    expect(more).toEqual({ allow: [], forbid: [...p.forbid!, { action: 'send' }] });
    expect(withNarrow(more, 'send', false, false)).toEqual(p);
    expect(withNarrow({ forbid: [{ action: 'send' }] }, 'send', false, false)).toEqual({});
  });

  it('allow absent and allow [] differ; order and an empty forbid do not', () => {
    expect(samePolicy({}, { allow: [] })).toBe(false);
    expect(samePolicy({}, { forbid: [] })).toBe(true);
    expect(samePolicy({ forbid: [{ action: 'send' }, { action: 'write' }] }, { forbid: [{ action: 'write' }, { action: 'send' }] })).toBe(true);
  });

  it('no box changes only a permissions line on anything', () => {
    const p: KeyPolicy = { forbid: [{ action: 'permissions' }, { action: 'permissions', on: 'Key::x' }, { action: 'send' }] };
    expect(withNoBox(p, true)).toEqual({ forbid: [{ action: 'permissions', except: ['box'] }, p.forbid![1], p.forbid![2]] });
    expect(withNoBox(withNoBox(p, true), false)).toEqual(p);
  });

  it('text that is not JSON when the source changes gets the new lines once it is', () => {
    const at = { text: '{"forbid": [', base: {}, noBox: false };
    const copy = { forbid: [...COPY_LINES] };
    const bad = linesNow(at, copy, false, null);
    expect(bad).toEqual({ at, why: 'This is not JSON yet.' });
    const good = linesNow({ ...bad.at, text: '{"forbid": [{"action": "send"}]}' }, copy, false, null);
    expect(good).toMatchObject({ policy: { forbid: [...COPY_LINES, { action: 'send' }] } });
  });
});
