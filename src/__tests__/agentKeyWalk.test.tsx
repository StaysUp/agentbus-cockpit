// @vitest-environment jsdom
// Many walks through the agent form, each a row of steps a person or someone
// else takes: From, the box, a switch, a typed text, the key changed
// elsewhere, and a save in which one call fails or none. After each step the form
// shows exactly the lines worked out here from the steps, and says them in words;
// once it closes, the key holds them. The service is a small one, with the rules
// of 0.7.4. Nothing here uses the cockpit's own reading of lines.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { ApiKey, ApiKeysApi, KeyPolicy, PolicyRule } from '../data/apiKeys';
import { AgentPackage } from '../data/packages';
import { Harness, SavedAgent } from '../types';
import { choose, click, flush, render, unmountAll } from './helpers';

const HARNESSES = [{ name: 'claude', label: 'Claude Code', found: true, access: [{ kind: 'subscription', label: 'Subscription', models: [] }] } as Harness];
const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', policy: {}, version: 1, inherits: [] };
const ID = 'key_00000000000000dd';
const LEVELS = ['permissions', 'send', 'delete', 'write'] as const;
type Level = (typeof LEVELS)[number];
const COPY: PolicyRule[] = [{ action: 'permissions' }, { action: 'applyWorkspace' }];
const POLICIES: KeyPolicy[] = [
  {},
  { forbid: [{ action: 'send' }] },
  { forbid: [{ action: 'permissions', except: ['box'] }, { action: 'write', except: ['applyWorkspace'] }] },
  { forbid: [{ action: 'permissions' }, { action: 'startTurn', on: 'Agent::Boss' }] },
  { forbid: [{ action: 'permissions', except: ['createAgent', 'box'] }, { action: 'delete', on: 'Session::s1' }] },
  { forbid: [{ action: 'applyWorkspace' }, { action: 'write', on: 'Integration::*' }, { action: 'permissions', except: ['createAgent'] }] },
  { allow: [{ action: 'read' }, { action: 'createAgent' }], forbid: [...COPY] },
];
const PACKAGES: AgentPackage[] = POLICIES.slice(2).map((policy, i) => ({
  kind: 'agent', package: `p${i}`, version: 1, needs: { policy }, spec: { name: `P${i}`, harness: 'claude', access: 'subscription', mode: i % 2 ? 'copy' : 'direct' },
}));

// The same numbers on every run.
function dice(seed: number) {
  let a = seed * 0x9e3779b1;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return <T,>(of: readonly T[]): T => of[Math.floor(next() * of.length)];
}

// The lines, by the rules of the brief.
const text = (r: PolicyRule) => JSON.stringify([r.action, r.on ?? '', r.except ?? []]);
const exact = (p: KeyPolicy) => ({ allow: p.allow?.map(text).sort(), forbid: (p.forbid ?? []).map(text).sort() });
const whole = (r: PolicyRule, l: string) => r.action === l && !r.on;
const switched = (p: KeyPolicy, l: Level, may: boolean, none: boolean): KeyPolicy => {
  if (may && p.allow) return p;
  const rest = (p.forbid ?? []).filter((r) => !whole(r, l));
  return { ...p, forbid: may ? rest : [...rest, l === 'permissions' && none ? { action: l, except: ['box'] } : { action: l }] };
};
const boxed = (p: KeyPolicy, none: boolean): KeyPolicy => {
  const seen = new Set<string>();
  const forbid = (p.forbid ?? []).map((r) => {
    if (!whole(r, 'permissions') || (none && r.except?.includes('box'))) return r;
    const except = [...(r.except ?? []).filter((x) => x !== 'box'), ...(none ? ['box'] : [])];
    return { action: r.action, ...(except.length ? { except } : {}) };
  });
  return { ...p, forbid: forbid.filter((r) => !seen.has(text(r)) && seen.add(text(r))) };
};
// The words, each written out.
const SAYS: Record<string, string> = {
  read: 'read', write: 'write', send: 'send', delete: 'delete', permissions: 'change permissions', box: 'box',
  createAgent: 'create agent', applyWorkspace: 'apply workspace', startTurn: 'start turn',
  'Agent::Boss': ' on agent Boss', 'Session::s1': ' on session s1', 'Integration::*': ' on every integration',
};
const line = (r: PolicyRule) => `${SAYS[r.action]}${r.on ? SAYS[r.on] : ''}${r.except?.length ? ` (except ${r.except.map((x) => SAYS[x]).join(', ')})` : ''}`;
const parts = (s: string) => s.replace(/\.$/, '').split(/, | and | or |: |\. |May not /).filter(Boolean).sort();
const rowWords = (p: KeyPolicy) =>
  parts(`${p.allow ? `Allows only: ${p.allow.map(line).join(', ')}. ` : 'Keeps everything the keys above it allow. '}${p.forbid?.length ? `May not ${p.forbid.map(line).join(', ')}.` : ''}`);

// The box and the mode, and what going from one to another does to lines.
type At = { box: string; mode: string };
const bare = (x: At) => x.box === 'none' && x.mode !== 'copy';
const turned = (p: KeyPolicy, was: At, now: At): KeyPolicy => (bare(now) && !bare(was) ? boxed(p, true) : was.box !== '' && now.box === '' ? boxed(p, false) : p);

type Fail = '' | 'agent' | 'key' | 'list' | 'gone';

// The service: one agent, its key, and the rules of a save. seen is the key as
// it last told it to the form.
function service(policy: KeyPolicy, agent: Partial<SavedAgent>) {
  const key: ApiKey = { id: ID, name: 'Writer', policy, version: 1, made_by: ROOT.id, inherits: [ROOT.id] };
  const at = {
    key, seen: null as ApiKey | null, fail: '' as Fail, made: undefined as KeyPolicy | undefined, closed: false, calls: [] as string[],
    agent: { id: 'a_1', name: 'Writer', harness: 'claude', access: 'subscription', key_id: ID, ...agent } as SavedAgent,
  };
  const call = (what: 'agent' | 'key') => {
    at.calls.push(what);
    if (at.fail !== what) return;
    at.fail = '';
    throw new Error('no answer');
  };
  const api: ApiKeysApi = {
    list: async () => {
      at.seen = at.fail === 'list' || at.fail === 'gone' ? null : at.key;
      if (at.fail === 'list') throw new Error('no answer');
      return at.seen ? [ROOT, { ...at.key }] : [ROOT];
    },
    me: async () => ROOT,
    create: vi.fn(),
    made: vi.fn(),
    revoke: vi.fn(),
    signIns: vi.fn(),
    endSignIn: vi.fn(),
    update: async (_id, version, next) => {
      call('key');
      if (version !== at.key.version) throw Object.assign(new Error('changed'), { stale: { words: 'changed', version: at.key.version! } });
      at.seen = at.key = { ...at.key, policy: next, version: version + 1 };
      return { ...at.key };
    },
  };
  const update = async (_id: string, f: object) => {
    call('agent');
    at.agent = { ...at.agent, ...f } as SavedAgent;
    return at.agent;
  };
  const create = async (f: object) => {
    call('agent');
    const body = f as { policy?: KeyPolicy; from?: { package: string }; mode?: string };
    const pkg = PACKAGES.find((p) => p.package === body.from?.package);
    at.made = body.policy ?? pkg?.needs?.policy ?? {};
    return { ...body, id: 'a_new' } as unknown as SavedAgent;
  };
  return { at, api, update, create };
}

async function walk(seed: number, editing: boolean) {
  const pick = dice(seed);
  const start = pick(POLICIES);
  const svc = service(start, { mode: pick(['direct', 'direct', 'copy', ''] as const), box: pick(['', 'none', 'asker'] as const) });
  const { at } = svc;
  const trail: string[] = [editing ? `edit ${JSON.stringify(start)} ${at.agent.mode} box:${at.agent.box ?? ''}` : 'new'];
  const say = (what = '') => `${what} seed ${seed}: ${trail.join(' > ')}`;
  const { container: c } = await render(
    <AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={svc.create} updateAgent={svc.update} onClose={() => (at.closed = true)}
      edit={editing ? at.agent : undefined} keys={svc.api} loadPackages={async () => PACKAGES} readPackage={async (n) => PACKAGES.find((p) => p.package === n)!} />,
  );
  for (let i = 0; i < 4; i++) await flush();
  const q = <T extends Element>(sel: string) => c.querySelector<T>(sel);
  const view = async (v: 'switches' | 'lines') => q(`[data-view="${v}"]`) && click(q(`[data-view="${v}"]`));

  // What the person did. typed: the lines of their text, null while it is none,
  // and the box and mode it was typed under. The switches go on top of it.
  let given: Partial<Record<Level, boolean>> = {};
  let typed: { lines: KeyPolicy | null; at: At } | null = null;
  let mode: string = editing ? at.agent.mode! : 'direct';
  let from = '';
  let box: string = editing ? at.agent.box! : '';
  const opened: At = { box, mode: editing ? mode : '' };
  // What a save that went half through did to the key: from these lines to those.
  type Held = { p: KeyPolicy; at: At };
  let did: { from: Held; to: Held } | null = null;
  const same = (a: KeyPolicy, b: KeyPolicy) => JSON.stringify(exact(a)) === JSON.stringify(exact(b));
  const startOf = (key: KeyPolicy): Held => (!did ? { p: key, at: opened } : same(key, did.to.p) ? did.from : { p: key, at: did.to.at });

  const model = (key: KeyPolicy): KeyPolicy | null => {
    if (typed && !typed.lines) return null;
    const now = { box, mode };
    const pkg = PACKAGES.find((p) => p.package === from)?.needs?.policy;
    const was = startOf(key);
    let p = editing ? was.p : (pkg ?? {});
    p = typed ? turned(typed.lines!, typed.at, now) : turned(p, was.at, now);
    for (const l of LEVELS) if (given[l] !== undefined) p = switched(p, l, given[l], box !== '' && mode !== 'copy');
    return p;
  };
  const unread = () => editing && !at.seen;
  const shown = () => (unread() ? null : model(at.seen?.policy ?? {}));

  // The words under the lines, as they last stood.
  let words: string | null = null;
  const check = async () => {
    words = null;
    if (unread()) {
      expect(q('.agent-key button, .agent-key textarea'), say('unread')).toBeNull();
      return;
    }
    await view('lines');
    const now = shown();
    if (!now) {
      // No lines yet: the switches stand still and say why.
      expect(q('.agent-key label .nd-note')!.textContent, say('no lines')).toBe('This is not JSON yet.');
      if (!q('[data-view]')) return;
      await view('switches');
      expect(q<HTMLButtonElement>('[name="may-send"]')!.disabled, say('no lines')).toBe(true);
      expect(q('.agent-key .form-error')!.textContent, say('no lines')).toBe('This is not JSON yet.');
      return;
    }
    expect(exact(JSON.parse(q<HTMLTextAreaElement>('[name="lines"]')!.value)), say('lines')).toEqual(exact(now));
    words = q('.agent-key label .nd-note')!.textContent!;
    expect(parts(words), say('words')).toEqual(rowWords(now));
    await view('switches');
    const also = (now.forbid ?? []).filter((r) => r.on || !(LEVELS as readonly string[]).includes(r.action));
    expect(q('.key-also')?.textContent && parts(q('.key-also')!.textContent!), say('also')).toEqual(now.allow || !also.length ? undefined : ['Also may not', ...also.map(line)].sort());
    for (const l of LEVELS) {
      const [sw, lines] = [q(`[name="may-${l}"]`), (now.forbid ?? []).filter((r) => whole(r, l))];
      expect(sw?.getAttribute('aria-checked'), say(l)).toBe(now.allow ? undefined : String(!lines.length));
      const skipped = lines.every((r) => r.except?.includes('createAgent')) && lines.length ? 'Off, except create agent.' : l === 'write' && lines.length && lines.every((r) => r.except?.includes('applyWorkspace')) ? 'Off, except apply workspace.' : undefined;
      if (sw) expect(sw.closest('.may-row')!.querySelector('.key-except')?.textContent, say(`${l} skips`)).toBe(skipped);
    }
  };

  await check();
  for (let i = 0; i < 12 && !at.closed; i++) {
    const step = pick(['box', 'box', 'switch', 'switch', 'switch', 'text', 'back', 'elsewhere', 'save', 'save', ...(editing ? [] : ['from', 'from'])]);
    if (step === 'from') {
      const to = pick(['harness:claude', ...PACKAGES.map((p) => `package:${p.package}`)]);
      if (q<HTMLElement>('[name="from"]')!.textContent === (to === 'harness:claude' ? 'Claude Code' : to.slice(8))) continue;
      trail.push(to);
      await choose(c, 'from', to);
      await flush();
      from = to.startsWith('package:') ? to.slice(8) : '';
      mode = PACKAGES.find((p) => p.package === from)?.spec.mode ?? 'direct';
    } else if (step === 'box') {
      const three = [...c.querySelectorAll('[data-box]')].map((x) => x.getAttribute('data-box')!);
      if (!three.length && !q('[name="box"]')) continue;
      box = three.length ? pick(three) : box === 'none' ? '' : 'none';
      trail.push(`box ${box}`);
      await click(q(three.length ? `[data-box="${box}"]` : '[name="box"]'));
    } else if (step === 'switch') {
      const l = pick(LEVELS);
      const b = q<HTMLButtonElement>(`[name="may-${l}"]`);
      if (!b || b.disabled) continue;
      const may = b.getAttribute('aria-checked') !== 'true';
      trail.push(`${l} ${may}`);
      await click(b);
      given = { ...given, [l]: may };
    } else if (step === 'text') {
      await view('lines');
      const el = q<HTMLTextAreaElement>('[name="lines"]');
      if (!el) continue;
      const lines = pick([...POLICIES, null]);
      const value = lines ? JSON.stringify(lines) : '{"forbid": [';
      // A browser says nothing of a text put in place of the same one.
      if (el.value === value) continue;
      trail.push(`type ${value}`);
      typed = { lines, at: { box, mode } };
      given = {};
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    } else if (step === 'back') {
      if (!q('.key-under')) continue;
      trail.push('use these');
      await click(q('.key-under'));
      expect(q('.key-stale'), say('notice')).toBeNull();
      typed = null;
      given = {};
    } else if (step === 'elsewhere') {
      if (!editing) continue;
      const policy = pick(POLICIES);
      trail.push(`elsewhere ${JSON.stringify(policy)}`);
      at.key = { ...at.key, policy, version: at.key.version! + 1 };
    } else {
      const fail = pick<Fail>(['', '', 'agent', 'key', 'list', 'gone']);
      trail.push(`save ${fail}`);
      const [before, seen] = [at.key, at.seen];
      const wanted = shown();
      const said = words;
      [at.fail, at.calls] = [fail, []];
      await act(async () => q<HTMLFormElement>('form.agent-form')!.requestSubmit());
      for (let n = 0; n < 8; n++) await flush();
      at.fail = '';
      expect(at.calls.length, say('calls')).toBeLessThanOrEqual(2);
      if (at.calls.length === 2) expect(at.calls, say('order')).toEqual(['key', 'agent']);
      if (typed && !typed.lines) expect([at.closed, at.calls], say()).toEqual([false, []]);
      else if (at.closed) {
        if (editing) expect([at.agent.mode, at.agent.box], say('agent')).toEqual([mode, box]);
        const holds = editing ? at.key.policy! : at.made!;
        // The one case left alone: nothing to change, and a change elsewhere the
        // form had not read.
        const left = editing && seen && at.key === before && seen !== before;
        if (left) expect(exact(wanted!), say('left')).toEqual(exact(seen.policy!));
        else {
          expect(exact(holds), say('holds')).toEqual(exact(wanted ?? model(before.policy!)!));
          if (said && wanted) expect(parts(said), say('words sent')).toEqual(rowWords(holds));
        }
      } else if (editing) {
        const wrote = at.key !== before && at.seen === at.key && at.calls[0] === 'key';
        if (wrote) did = { from: startOf(before.policy!), to: { p: at.key.policy!, at: { box, mode } } };
        if (wrote && q('.key-saved')) expect(exact(at.key.policy!), say('saved')).toEqual(exact(shown()!));
      }
    }
    if (!at.closed) await check();
  }
  unmountAll();
  return trail.length;
}

afterEach(() => unmountAll());

describe('walks through the form', () => {
  // In blocks, so a failure names a short one.
  it.each(Array.from({ length: 10 }, (_, i) => i))('show, say and save the same lines, block %i', async (block) => {
    let steps = 0;
    for (let i = 0; i < 40; i++) steps += await walk(block * 100 + i, i % 4 !== 0);
    expect(steps).toBeGreaterThan(200);
  });
});
