// @vitest-environment jsdom
// An agent's key in its form (0.7.5): one row that says what it holds, four
// switches and the lines themselves. A new agent's policy is sent only when it
// is narrowed, over the lines it would get anyway; an edit sends back every line
// it did not change. A service whose keys hold no lines shows none of it.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { alsoMayNot, ApiKey, ApiKeysApi, COPY_LINES, hasSwitches, offExcept, KeyPolicy, linesNow, mayDo, samePolicy, withCopyLines, withMay, withNoBox } from '../data/apiKeys';
import { AgentPackage } from '../data/packages';
import { Harness, SavedAgent } from '../types';
import { choose, click, flushTurns, openMore, render, unmountAll } from './helpers';

const HARNESSES: Harness[] = [{ name: 'claude', label: 'Claude Code', found: true, signed_in: true, access: [{ kind: 'subscription', label: 'Subscription', models: ['opus'] }] } as Harness];
const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', policy: {}, version: 1, inherits: [] };
const SIGNIN: ApiKey = { id: 'key_00000000000000ee', name: 'cockpit, Chrome, Dec 22', policy: {}, version: 1, made_by: ROOT.id, inherits: [ROOT.id], signin: true };
const OWN: ApiKey = { id: 'key_00000000000000dd', name: 'Writer', policy: { forbid: [{ action: 'send' }] }, version: 2, made_by: ROOT.id, inherits: [ROOT.id], agent: 'a_0123456789abcdef' };
const WRITER = { id: 'a_0123456789abcdef', name: 'Writer', harness: 'claude', access: 'subscription', key_id: OWN.id } as SavedAgent;

const PKG_LINES: KeyPolicy = { forbid: [{ action: 'permissions', except: ['createAgent'] }, { action: 'write', on: 'Integration::*' }] };
const ALLOWS: KeyPolicy = { allow: [{ action: 'read' }, { action: 'createAgent' }], forbid: [{ action: 'permissions', except: ['createAgent'] }] };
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
    flip: (level: string) => click(q(`[name="may-${level}"]`)),
    off: () => [...c.querySelectorAll('[name^="may-"][aria-checked="false"]')].map((x) => x.getAttribute('name')!.slice(4)),
    foot: (sel: string) => q(`.nd-foot ${sel}`)?.textContent,
    // Shows the lines: a key with an allow list shows them at once.
    lines: async () => q('.key-lines') && click(q('.key-lines')),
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
    expect(pack.line()).toBe('May not change permissions (except create agent) or write on every integration.');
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
      await f.flip('write');
      if (first === 'switch') await choose(f.c, 'from', 'package:lead');
      await f.save();
      expect(sentPolicy(f)).toEqual({ forbid: [...PKG_LINES.forbid!, { action: 'write' }] });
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
    expect(f.off()).toEqual(['permissions']);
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
    expect(sentPolicy(f)).toEqual({ forbid: [{ action: 'permissions', except: ['createAgent', 'box'] }, PKG_LINES.forbid![1]] });
  });

  it('starts Edit lines from the lines it would get, so taking one out is a choice', async () => {
    const f = await form(keys());
    await f.press('[data-mode="copy"]');
    await f.open();
    await f.lines();
    expect(JSON.parse(f.text().value)).toEqual({ forbid: COPY_LINES });
    await f.type('{"forbid": [{"action": "permissions"}]}');
    await f.save();
    expect(sentPolicy(f)).toEqual({ forbid: [{ action: 'permissions' }] });
  });

  it('sends nothing while the lines are not JSON, and says why with the row closed', async () => {
    const f = await form(keys());
    await f.open();
    await f.lines();
    await f.type('{"forbid": [');
    expect((f.c.querySelector('[name="may-send"]') as HTMLButtonElement).disabled).toBe(true);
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
    forbid: [{ action: 'startTurn', on: 'Agent::Boss' }, { action: 'send' }, { action: 'delete', on: 'Session::s1' }, { action: 'permissions', except: ['createAgent'] }],
  };

  it('shows its own lines, with a switch off for each level a line takes', async () => {
    const f = await form(keys({ policy: HELD }), WRITER);
    expect(f.line()).toContain('May not start turn on agent Boss, send, delete on session s1');
    await f.open();
    expect(f.off()).toEqual(['permissions', 'send']);
  });

  it('sends back every line it did not change, with the version it read, before the agent', async () => {
    const api = keys({ policy: HELD, version: 7 });
    const f = await form(api, WRITER);
    await f.open();
    await f.flip('send');
    await f.flip('write');
    await f.save();
    expect(api.update).toHaveBeenCalledWith(OWN.id, 7, { forbid: [HELD.forbid![0], HELD.forbid![2], HELD.forbid![3], { action: 'write' }] });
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
    expect(f.off()).toEqual(['send', 'write']);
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
    expect(f.c.querySelector('.key-stale')!.textContent).toContain('The switches you set go on top.');
    // Send was allowed here, Delete was taken elsewhere.
    expect(f.off()).toEqual(['delete', 'write']);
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
  it('a switch takes out the lines of its level on anything, or leaves one, and touches no other', () => {
    const p: KeyPolicy = { forbid: [{ action: 'permissions', except: ['createAgent'] }, { action: 'send', on: 'Integration::slack' }] };
    expect(mayDo(p, 'send')).toBe(true);
    expect(mayDo(p, 'permissions')).toBe(false);
    expect(withMay(p, 'send', false, false)).toEqual({ forbid: [...p.forbid!, { action: 'send' }] });
    expect(withMay(withMay(p, 'send', false, false), 'send', true, false)).toEqual(p);
    expect(withMay(p, 'permissions', true, false)).toEqual({ forbid: [p.forbid![1]] });
    expect(withMay(p, 'permissions', false, false)).toEqual({ forbid: [{ action: 'permissions' }, p.forbid![1]] });
    expect(withMay({ forbid: [...p.forbid!, { action: 'permissions' }] }, 'permissions', false, true)).toEqual({ forbid: [{ action: 'permissions', except: ['box'] }, p.forbid![1]] });
  });

  it('an allow list has no switches: one set before still takes away, and never adds', () => {
    expect(hasSwitches(ALLOWS)).toBe(false);
    expect(withMay(ALLOWS, 'permissions', true, false)).toEqual(ALLOWS);
    expect(withMay(ALLOWS, 'send', false, false)).toEqual({ allow: ALLOWS.allow, forbid: [...ALLOWS.forbid!, { action: 'send' }] });
  });

  it('says what each line does that is not a whole level', () => {
    const p: KeyPolicy = { forbid: [{ action: 'permissions', except: ['createAgent', 'box'] }, { action: 'applyWorkspace' }, { action: 'write', on: 'Integration::*' }, { action: 'read' }] };
    expect(offExcept(p, 'permissions')).toBe('create agent');
    expect(alsoMayNot(p)).toBe('apply workspace, write on every integration, read');
    // What one line skips and another does not is not allowed.
    expect(offExcept({ forbid: [...p.forbid!, { action: 'permissions' }] }, 'permissions')).toBe('');
    // An except that cannot be read is no switch's line, and is still said.
    const odd = { forbid: [{ action: 'send', except: 'x' }] } as unknown as KeyPolicy;
    expect(mayDo(odd, 'send')).toBe(true);
    expect(alsoMayNot(odd)).toBe('{"action":"send","except":"x"}');
  });

  it("adds Copy's lines as the service does: only those not held yet", () => {
    expect(withCopyLines({})).toEqual({ forbid: COPY_LINES });
    expect(withCopyLines({ forbid: [{ action: 'write' }, { action: 'permissions' }] })).toEqual({ forbid: [{ action: 'write' }, { action: 'permissions' }] });
    expect(withCopyLines({ forbid: [{ action: 'permissions', except: ['box'] }, { action: 'write', except: ['startTurn'] }] }).forbid).toHaveLength(3);
    expect(withCopyLines({ forbid: [{ action: 'permissions' }, { action: 'write', except: ['applyWorkspace'] }] }).forbid).toHaveLength(3);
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

  it('box off takes box out of every permissions line on anything, whatever else it skips', () => {
    const p: KeyPolicy = { forbid: [{ action: 'permissions', except: ['createAgent', 'box'] }, { action: 'permissions', except: ['Box::none'] }, { action: 'permissions', on: 'Key::x', except: ['box'] }] };
    expect(withNoBox(p, false)).toEqual({ forbid: [{ action: 'permissions', except: ['createAgent'] }, { action: 'permissions' }, p.forbid![2]] });
    expect(withNoBox({ forbid: [{ action: 'permissions', except: ['box'] }, { action: 'permissions' }] }, false)).toEqual({ forbid: [{ action: 'permissions' }] });
  });

  it('a typed text is the whole of the lines, and nothing is merged into it', () => {
    const set = { text: '{"forbid": [{"action": "send"}]}', over: {} };
    const copy = { forbid: [...COPY_LINES] };
    expect(linesNow(set, {}, { none: false })).toMatchObject({ policy: { forbid: [{ action: 'send' }] }, moved: false });
    expect(linesNow(set, copy, { none: true, set: true })).toMatchObject({ policy: { forbid: [{ action: 'send' }] }, moved: true });
    expect(linesNow({ ...set, text: '{"forbid": [' }, copy, { none: false })).toMatchObject({ why: 'This is not JSON yet.', moved: true });
  });
});

describe('the findings of the first review', () => {
  const READS = [{ action: 'read' }, { action: 'write' }, { action: 'send' }];
  const stale = (version: number) => Object.assign(new Error('changed'), { stale: { words: "the key's policy changed since that version: read it again", version } });

  it('a switch set stays set when Mode goes to Copy and back, with another set between', async () => {
    const f = await form(keys());
    await f.open();
    await f.flip('permissions');
    await f.press('[data-mode="copy"]');
    await f.flip('send');
    await f.press('[data-mode="direct"]');
    expect(f.off()).toEqual(['permissions', 'send']);
    await f.save();
    expect(sentPolicy(f)).toEqual({ forbid: [{ action: 'permissions' }, { action: 'send' }] });
  });

  it('a switch set stays set when From goes to a package and back', async () => {
    const f = await form(keys());
    await f.open();
    await f.flip('permissions');
    await choose(f.c, 'from', 'package:lead');
    await f.flip('write');
    await choose(f.c, 'from', 'harness:claude');
    expect(f.off()).toEqual(['permissions', 'write']);
  });

  it('box off takes box out of a line that skips more, on edit and on create', async () => {
    const api = keys({ policy: { forbid: [{ action: 'permissions', except: ['createAgent', 'box'] }] } });
    const f = await form(api, { ...WRITER, mode: 'direct', box: 'none' });
    await f.press('[name="box"]');
    await f.save();
    expect(api.update).toHaveBeenCalledWith(OWN.id, 2, { forbid: [{ action: 'permissions', except: ['createAgent'] }] });
    unmountAll();
    const g = await form(keys(), undefined, { ...PKG, spec: { ...PKG.spec, mode: 'direct' } });
    await choose(g.c, 'from', 'package:lead');
    await g.open();
    await g.press('[name="box"]');
    await g.flip('write');
    await g.press('[name="box"]');
    await g.save();
    expect(sentPolicy(g)).toEqual({ forbid: [...PKG_LINES.forbid!, { action: 'write' }] });
  });

  it('a line that skips box stays when the box was not touched, also when Mode ends it', async () => {
    const policy = { forbid: [...COPY_LINES, { action: 'permissions', except: ['box'] }] };
    const api = keys({ policy });
    const f = await form(api, { ...WRITER, mode: 'direct', box: 'none' });
    await f.press('[data-mode="copy"]');
    await f.save();
    expect(api.update).not.toHaveBeenCalled();
    expect(f.put).toHaveBeenCalledTimes(1);
  });

  it('a 409 over a typed text says it takes the place of the lines now, and the person can go back to those', async () => {
    const api = keys({ policy: { allow: READS } });
    api.update.mockRejectedValueOnce(stale(3));
    const f = await form(api, WRITER);
    await f.open();
    await f.lines();
    await f.type(JSON.stringify({ allow: READS.slice(0, 2) }));
    expect(f.c.querySelector('.key-stale')).toBeNull();
    api.list.mockResolvedValue([ROOT, SIGNIN, { ...OWN, version: 3, policy: { allow: [{ action: 'read' }] } }]);
    await f.save();
    expect(f.foot('.key-stale')).toBe('The lines you typed are sent in place of these, version 3: Allows only: read. Use these');
    expect(JSON.parse(f.text().value)).toEqual({ allow: READS.slice(0, 2) });
    await click(f.c.querySelector('.key-under'));
    expect(JSON.parse(f.text().value)).toEqual({ allow: [{ action: 'read' }] });
    await f.save();
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(f.put).toHaveBeenCalledTimes(1);
  });

  it('Use these ends the notice of a 409, and it speaks of the box only when that was changed', async () => {
    const api = keys({ policy: {} });
    api.update.mockRejectedValueOnce(stale(3));
    const f = await form(api, { ...WRITER, mode: 'direct' });
    await f.open();
    await f.lines();
    await f.type('{"forbid": [{"action": "write"}]}');
    api.list.mockResolvedValue([ROOT, SIGNIN, { ...OWN, version: 3, policy: { forbid: [{ action: 'permissions' }] } }]);
    await f.save();
    await click(f.c.querySelector('.key-under'));
    expect(f.c.querySelector('.key-stale')).toBeNull();
    await f.press('[name="box"]');
    api.update.mockRejectedValueOnce(stale(4));
    await f.save();
    expect(f.foot('.key-stale')).toContain('Your change of the box goes on top.');
  });

  it('a key with an allow list opens its lines, with no switches', async () => {
    const f = await form(keys({ policy: ALLOWS }), WRITER);
    await f.open();
    expect(f.line()).toBe('Allows only: read and create agent. May not change permissions (except create agent).');
    expect(f.c.querySelector('[role="switch"][name^="may-"], .key-lines, .key-also')).toBeNull();
    expect(JSON.parse(f.text().value)).toEqual(ALLOWS);
    // The text stays in place while what is typed is no lines yet.
    const box = f.text();
    await f.type('{');
    expect(f.text()).toBe(box);
    await f.type('{}');
    expect(f.text()).toBe(box);
    expect(f.off()).toEqual([]);
  });

  it('says under the switches what they do not stand for', async () => {
    const f = await form(keys({ policy: { forbid: [...PKG_LINES.forbid!, { action: 'applyWorkspace' }] } }), WRITER);
    await f.open();
    expect(f.c.querySelector('.key-except')!.textContent).toBe('Off, except create agent.');
    expect(f.c.querySelector('.key-also')!.textContent).toBe('Also may not: write on every integration, apply workspace.');
    await f.flip('permissions');
    expect(f.c.querySelector('.key-except')).toBeNull();
    expect(f.line()).toBe('May not write on every integration or apply workspace.');
  });

  it('typed lines stay whole when From or Mode changes, and the form says in place of what', async () => {
    const f = await form(keys());
    await f.open();
    await f.lines();
    await f.type('{"forbid": [{"action": "send"}]}');
    await f.press('[data-mode="copy"]');
    expect(f.c.querySelector('.key-stale')!.textContent).toBe('The lines you typed are sent in place of these: Keeps everything the keys above it allow. May not change permissions or apply workspace. Use these');
    await f.flip('write');
    expect(JSON.parse(f.text().value)).toEqual({ forbid: [{ action: 'send' }, { action: 'write' }] });
    await f.press('[data-mode="direct"]');
    expect(f.c.querySelector('.key-stale')).toBeNull();
    await f.press('[data-mode="copy"]');
    await f.save();
    expect(sentPolicy(f)).toEqual({ forbid: [{ action: 'send' }, { action: 'write' }] });
  });

  it('says that the key is saved when the agent is not, and a box put back after it goes back on the key', async () => {
    const api = keys({ policy: { forbid: [{ action: 'permissions' }] } });
    const f = await form(api, { ...WRITER, mode: 'direct' });
    f.put.mockRejectedValueOnce(new Error('an agent named "Writer" already exists'));
    await f.press('[name="box"]');
    await f.save();
    expect(f.foot('.form-error')).toBe('an agent named "Writer" already exists');
    expect(f.foot('.key-saved')).toBe('Its key is saved, version 3: Keeps everything the keys above it allow. May not change permissions (except box). The agent is not.');
    await f.press('[name="box"]');
    await f.save();
    expect(api.update).toHaveBeenLastCalledWith(OWN.id, 3, { forbid: [{ action: 'permissions' }] });
    expect(f.onClose).toHaveBeenCalledTimes(1);
  });

  it("shows Copy's two lines before an edit from Direct to Copy is saved, and leaves them to the service", async () => {
    const api = keys();
    const f = await form(api, { ...WRITER, mode: 'direct' });
    await f.press('[data-mode="copy"]');
    expect(f.line()).toBe('May not send, change permissions or apply workspace.');
    api.list.mockResolvedValue([ROOT, SIGNIN, { ...OWN, version: 3, policy: { forbid: [{ action: 'send' }, ...COPY_LINES] } }]);
    await f.save();
    expect(api.update).not.toHaveBeenCalled();
    expect(f.onClose).toHaveBeenCalledTimes(1);
  });

  it.each(['read', 'missing', 'write'])('an edit to Copy with a Copy line taken out saves the agent, then the key; when the %s fails it stays open and the next save puts it right', async (what) => {
    const api = keys({ policy: {} });
    const f = await form(api, { ...WRITER, mode: 'direct' });
    await f.press('[data-mode="copy"]');
    await f.open();
    await f.flip('permissions');
    expect(f.line()).toBe('May not apply workspace.');
    const held = { ...OWN, version: 4, policy: { forbid: [{ action: 'permissions' }, { action: 'applyWorkspace' }] } };
    api.list.mockResolvedValue([ROOT, SIGNIN, held]);
    if (what === 'read') api.list.mockRejectedValueOnce(new Error('no answer'));
    else if (what === 'missing') api.list.mockResolvedValueOnce([ROOT, SIGNIN]);
    else api.update.mockRejectedValueOnce(new Error('no answer'));
    await f.save();
    expect(f.onClose).not.toHaveBeenCalled();
    expect(f.put).toHaveBeenCalledTimes(1);
    expect(f.foot('.form-error')).toBe(what === 'missing' ? `The key ${OWN.id} is not in the list: it was revoked, or your key may not read it.` : 'no answer');
    expect(f.foot('.agent-half')).toBe(what === 'write' ? 'The agent is saved. Its key is not: Keeps everything the keys above it allow. May not change permissions or apply workspace.' : 'The agent is saved. Its key is not.');
    // It shows no lines it did not read.
    if (what !== 'write') expect(f.text()).toBeNull();
    if (what === 'read') expect(f.line()).toBe('Its lines could not be read.');
    await f.save();
    expect(api.update).toHaveBeenLastCalledWith(OWN.id, 4, { forbid: [{ action: 'applyWorkspace' }] });
    expect(f.onClose).toHaveBeenCalledTimes(1);
  });

  it('an edit to Copy whose key changed elsewhere meanwhile shows it, and does not write over it', async () => {
    const api = keys({ policy: {} });
    const f = await form(api, { ...WRITER, mode: 'direct' });
    await f.press('[data-mode="copy"]');
    api.list.mockResolvedValue([ROOT, SIGNIN, { ...OWN, version: 5, policy: { forbid: [{ action: 'write' }, { action: 'permissions' }] } }]);
    await f.save();
    expect(f.onClose).not.toHaveBeenCalled();
    expect(f.foot('.key-stale')).toBe('Its lines now, version 5: Keeps everything the keys above it allow. May not write or change permissions. ');
    await f.save();
    expect(api.update).not.toHaveBeenCalled();
    expect(f.onClose).toHaveBeenCalledTimes(1);
  });

  it('never saves the agent alone when the key can no longer be read', async () => {
    const api = keys();
    api.update.mockRejectedValueOnce(stale(3));
    const f = await form(api, WRITER);
    await f.open();
    await f.flip('write');
    api.list.mockResolvedValue([ROOT, SIGNIN, { ...OWN, version: 3, policy: undefined }]);
    await f.save();
    await f.save();
    expect(f.put).not.toHaveBeenCalled();
    expect(f.foot('.form-error')).toBe('Its lines cannot be read, so it allows nothing.');
  });

  it('starts a Direct agent with all four on, under May, and says the summary once', async () => {
    const f = await form(keys());
    await f.open();
    expect(f.off()).toEqual([]);
    expect(f.c.querySelector('.agent-key fieldset')!.textContent).toContain('MayNever more than first key may.');
    await f.flip('send');
    const link = f.c.querySelector('.key-lines')!;
    expect(link.textContent).toBe('Edit lines');
    await click(link);
    expect(link.textContent).toBe('Hide lines');
    expect(f.c.querySelector('.agent-key')!.textContent!.split('May not send.')).toHaveLength(2);
  });

  it('names the field Harness on edit, a package by its title, and has the harness a package fixes behind More', async () => {
    const two = [...HARNESSES, { ...HARNESSES[0], name: 'codex', label: 'Codex' }];
    const labels = (c: Element) => [...c.querySelectorAll('.nd-field > span:first-child')].map((x) => x.textContent);
    const e = await render(<AgentsDialog loadHarnesses={async () => two} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} edit={{ ...WRITER, mode: 'direct' }} />);
    await flushTurns();
    expect(labels(e.container)).toContain('Harness');
    expect(labels(e.container)).not.toContain('From');
    const create = vi.fn(async (f: object) => ({ ...f, id: 'a_new' }) as SavedAgent);
    const { container: c } = await render(
      <AgentsDialog loadHarnesses={async () => two} createAgent={create} updateAgent={vi.fn()} onClose={() => undefined} loadPackages={async () => [{ ...PKG, title: 'Team lead' }]} readPackage={async () => PKG} />,
    );
    await flushTurns();
    await choose(c, 'from', 'package:lead');
    expect(c.querySelector('[name="from"]')!.textContent).toBe('Team lead');
    expect(c.querySelector('[data-harness]')).toBeNull();
    await openMore(c);
    await click(c.querySelector('[data-harness="codex"]'));
    // Not at the package's own, so More does not fold over it.
    expect(c.querySelector('.ad-more')).toBeNull();
    await act(async () => (c.querySelector('form.agent-form') as HTMLFormElement).requestSubmit());
    expect(create.mock.calls[0][0]).toMatchObject({ from: { package: 'lead' }, harness: 'codex' });
  });
});
