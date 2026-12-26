// @vitest-environment jsdom
// Many walks through the agent form, each a row of steps a person or someone
// else takes: From, Mode, the box, a switch, a typed text, the key changed
// elsewhere, and a save that fails or not. After each step no line is missing
// that the person did not take out, each switch has the value they gave it, and
// after a save the key holds what the form showed. The service is a small one,
// with the rules of 0.7.4; what is expected is worked out here from the steps.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { ApiKey, ApiKeysApi, KeyPolicy, PolicyRule } from '../data/apiKeys';
import { AgentPackage } from '../data/packages';
import { Harness, SavedAgent } from '../types';
import { choose, click, flush, openMore, render, unmountAll } from './helpers';

const HARNESSES = [{ name: 'claude', label: 'Claude Code', found: true, access: [{ kind: 'subscription', label: 'Subscription', models: [] }] } as Harness];
const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', policy: {}, version: 1, inherits: [] };
const ID = 'key_00000000000000dd';
const LEVELS = ['permissions', 'send', 'delete', 'write'] as const;
type Level = (typeof LEVELS)[number];
const COPY: PolicyRule[] = [{ action: 'permissions' }, { action: 'applyWorkspace' }];
const POLICIES: KeyPolicy[] = [
  {},
  { forbid: [{ action: 'send' }] },
  { forbid: [{ action: 'permissions' }, { action: 'startTurn', on: 'Agent::Boss' }] },
  { forbid: [{ action: 'permissions', except: ['createAgent', 'box'] }, { action: 'delete', on: 'Session::s1' }] },
  { allow: [{ action: 'read' }, { action: 'write' }], forbid: [{ action: 'permissions', except: ['box'] }] },
  { allow: [{ action: 'read' }, { action: 'send', on: 'Integration::slack' }, { action: 'createAgent' }], forbid: [...COPY] },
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

const noBoxIn = (r: PolicyRule) => (r.except ?? []).filter((x) => x !== 'box' && x !== 'Box::none');
// A line as text; with loose, whether it skips box is left out.
const text = (r: PolicyRule, loose = false) => JSON.stringify([r.action, r.on ?? '', loose ? noBoxIn(r) : (r.except ?? [])]);
const asSet = (p: KeyPolicy) => ({ allow: p.allow?.map((r) => text(r)).sort(), forbid: (p.forbid ?? []).map((r) => text(r)).sort() });

// The service: one agent, its key, and the rules of a save.
function service(policy: KeyPolicy, agent: Partial<SavedAgent>) {
  const key: ApiKey = { id: ID, name: 'Writer', policy, version: 1, made_by: ROOT.id, inherits: [ROOT.id] };
  const at = { key, agent: { id: 'a_1', name: 'Writer', harness: 'claude', access: 'subscription', key_id: ID, ...agent } as SavedAgent, fail: '' as '' | 'agent' | 'key', made: undefined as KeyPolicy | undefined, closed: false };
  const fails = (what: 'agent' | 'key') => {
    if (at.fail !== what) return;
    at.fail = '';
    throw new Error('no answer');
  };
  const api: ApiKeysApi = {
    offered: async () => true,
    list: async () => [ROOT, { ...at.key }],
    me: async () => ROOT,
    create: vi.fn(),
    made: vi.fn(),
    revoke: vi.fn(),
    update: async (_id, version, next) => {
      fails('key');
      if (version !== at.key.version) throw Object.assign(new Error('changed'), { stale: { words: 'changed', version: at.key.version! } });
      at.key = { ...at.key, policy: next, version: version + 1 };
      return { ...at.key };
    },
  };
  const update = async (_id: string, f: object) => {
    fails('agent');
    const was = at.agent;
    at.agent = { ...was, ...f } as SavedAgent;
    if (was.mode === 'direct' && at.agent.mode === 'copy') {
      const forbid = at.key.policy!.forbid ?? [];
      const lost = COPY.filter((l) => !forbid.some((r) => !r.on && !r.except?.length && (r.action === l.action || (l.action === 'applyWorkspace' && r.action === 'write'))));
      if (lost.length) at.key = { ...at.key, policy: { ...at.key.policy, forbid: [...forbid, ...lost] }, version: at.key.version! + 1 };
    }
    return at.agent;
  };
  const create = async (f: object) => {
    fails('agent');
    const body = f as { policy?: KeyPolicy; from?: { package: string }; mode?: string };
    const pkg = PACKAGES.find((p) => p.package === body.from?.package);
    const mode = body.mode ?? pkg?.spec.mode;
    at.made = body.policy ?? pkg?.needs?.policy ?? (mode === 'copy' ? { forbid: COPY } : {});
    return { ...body, id: 'a_new' } as unknown as SavedAgent;
  };
  return { at, api, update, create };
}

async function walk(seed: number, editing: boolean) {
  const pick = dice(seed);
  const start = pick(POLICIES);
  const svc = service(start, { mode: pick(['direct', 'copy'] as const), ...(pick([true, false]) ? { box: 'none' as const } : {}) });
  const trail: string[] = [editing ? `edit ${JSON.stringify(start)} ${svc.at.agent.mode} box:${svc.at.agent.box ?? ''}` : 'new'];
  const { container: c } = await render(
    <AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={svc.create} updateAgent={svc.update} onClose={() => (svc.at.closed = true)}
      edit={editing ? svc.at.agent : undefined} keys={svc.api} loadPackages={async () => PACKAGES} readPackage={async (n) => PACKAGES.find((p) => p.package === n)!} />,
  );
  for (let i = 0; i < 4; i++) await flush();
  const q = <T extends Element>(sel: string) => c.querySelector<T>(sel);
  await openMore(c);
  await click(q('.agent-key .act-edit'));
  await click(q('.key-lines'));
  const shown = () => JSON.parse(q<HTMLTextAreaElement>('[name="lines"]')!.value) as KeyPolicy;

  // What the person did, and what the form has read.
  let given: Partial<Record<Level, boolean>> = {};
  let typed: string | null = null;
  let mode: string = editing ? svc.at.agent.mode! : 'direct';
  let from = '';
  let read = svc.at.key;
  let box: boolean | undefined;
  let agentMode: string = editing ? svc.at.agent.mode! : '';

  const check = () => {
    const say = `seed ${seed}: ${trail.join(' > ')}`;
    if (typed !== null && typed.endsWith('[')) return;
    const now = shown();
    for (const l of Object.keys(given) as Level[]) expect(q(`[name="may-${l}"]`)!.getAttribute('aria-checked'), `${l}, ${say}`).toBe(String(given[l]));
    if (typed !== null) return;
    const pkg = PACKAGES.find((p) => p.package === from);
    const under = editing ? read.policy! : (pkg?.needs?.policy ?? {});
    const copies = mode === 'copy' && (editing ? agentMode === 'direct' : !pkg) ? COPY : [];
    const forbid = (now.forbid ?? []).map((r) => text(r, true));
    for (const r of [...(under.forbid ?? []), ...copies]) {
      // Taken out by its own switch alone; Copy's apply line is held by write's.
      if (!r.on && given[r.action as Level] === true) continue;
      if (r.action === 'applyWorkspace' && forbid.includes(text({ action: 'write' }))) continue;
      expect(forbid, `${text(r)}, ${say}`).toContain(text(r, true));
    }
    // Nothing is there that nobody asked for.
    const known = [...(under.forbid ?? []), ...copies].map((r) => text(r, true));
    for (const r of now.forbid ?? []) expect(known.includes(text(r, true)) || given[r.action as Level] === false, `extra ${text(r)}, ${say}`).toBe(true);
    const added = (now.allow ?? []).slice(under.allow?.length ?? 0);
    expect(now.allow?.slice(0, under.allow!.length), say).toEqual(under.allow);
    for (const r of added) expect(given[r.action as Level], `allow ${text(r)}, ${say}`).toBe(true);
    if (box !== undefined && (!box || mode === 'direct'))
      for (const r of now.forbid ?? []) if (r.action === 'permissions' && !r.on) expect(noBoxIn(r).length < (r.except?.length ?? 0), `box ${text(r)}, ${say}`).toBe(box);
  };

  check();
  for (let i = 0; i < 10 && !svc.at.closed; i++) {
    const step = pick(['mode', 'mode', 'box', 'switch', 'switch', 'switch', 'text', 'back', 'elsewhere', 'save', ...(editing ? [] : ['from', 'from'])]);
    if (step === 'from') {
      const to = pick(['harness:claude', ...PACKAGES.map((p) => `package:${p.package}`)]);
      if (q<HTMLElement>('[name="from"]')!.textContent === (to === 'harness:claude' ? 'Claude Code' : to.slice(8))) continue;
      trail.push(to);
      await choose(c, 'from', to);
      await flush();
      from = to.startsWith('package:') ? to.slice(8) : '';
      mode = q('[data-mode="copy"]')?.getAttribute('aria-checked') === 'true' ? 'copy' : q('[data-mode="direct"]') ? 'direct' : (PACKAGES.find((p) => p.package === from)?.spec.mode ?? 'direct');
    } else if (step === 'mode') {
      mode = pick(['direct', 'copy']);
      trail.push(mode);
      await openMore(c);
      await click(q(`[data-mode="${mode}"]`));
    } else if (step === 'box') {
      await openMore(c);
      const b = q('[name="box"]');
      if (!b) continue;
      const on = b.getAttribute('aria-checked') !== 'true';
      const before = editing ? svc.at.agent.box === 'none' : false;
      trail.push(`box ${on}`);
      await click(b);
      // Put back to what it was, it is no change.
      box = typed === null && on !== before ? on : undefined;
    } else if (step === 'switch') {
      const l = pick(LEVELS);
      const b = q<HTMLButtonElement>(`[name="may-${l}"]`)!;
      if (b.disabled) continue;
      given = { ...given, [l]: b.getAttribute('aria-checked') !== 'true' };
      trail.push(`${l} ${given[l]}`);
      const was = shown();
      await click(b);
      // On a typed text, no line of another level moves.
      if (typed !== null) expect(asSet({ forbid: shown().forbid?.filter((r) => r.action !== l) }).forbid, trail.join(' > ')).toEqual(asSet({ forbid: was.forbid?.filter((r) => r.action !== l) }).forbid);
    } else if (step === 'text') {
      typed = pick([...POLICIES.map((p) => JSON.stringify(p)), '{"forbid": [']);
      trail.push(`type ${typed}`);
      given = {};
      box = undefined;
      const el = q<HTMLTextAreaElement>('[name="lines"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, typed);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(el.value).toBe(typed);
    } else if (step === 'back') {
      if (!q('.key-under')) continue;
      trail.push('use these');
      await click(q('.key-under'));
      // The text goes, with the presses that edited it.
      typed = null;
      given = {};
    } else if (step === 'elsewhere') {
      if (!editing) continue;
      const policy = pick(POLICIES);
      trail.push(`elsewhere ${JSON.stringify(policy)}`);
      svc.at.key = { ...svc.at.key, policy, version: svc.at.key.version! + 1 };
    } else {
      const fail = pick(['', 'agent', 'key'] as const);
      trail.push(`save ${fail && `failing ${fail}`}`);
      svc.at.fail = fail;
      const bad = typed?.endsWith('[');
      const wanted = bad ? null : shown();
      const before = svc.at.key;
      const seen = before.version === read.version;
      const wasBox = svc.at.agent.box;
      await act(async () => q<HTMLFormElement>('form.agent-form')!.requestSubmit());
      for (let n = 0; n < 6; n++) await flush();
      svc.at.fail = '';
      const say = `seed ${seed}: ${trail.join(' > ')}`;
      if (bad) expect(svc.at.closed, say).toBe(false);
      else if (!editing) {
        if (svc.at.closed) expect(asSet(svc.at.made!), say).toEqual(asSet(wanted!));
      } else if (svc.at.closed) {
        // A key changed elsewhere is written over only once the form has read it.
        if (seen) expect(asSet(svc.at.key.policy!), say).toEqual(asSet(wanted!));
        else expect((svc.at.key.policy!.forbid ?? []).slice(0, before.policy!.forbid?.length ?? 0), say).toEqual(before.policy!.forbid ?? []);
      } else if (svc.at.key.version !== before.version) {
        // One of the two went through: the key holds what was shown, and it says so.
        expect(q('.key-saved, .agent-half'), say).not.toBeNull();
        if (q('.key-saved')) expect(asSet(svc.at.key.policy!), say).toEqual(asSet(wanted!));
      } else if (!seen && q('.key-stale')) expect(q('.key-stale')!.textContent, say).toContain(typed !== null ? 'The lines you typed' : 'on top');
      // What the form has read since, and the box its key is right for now.
      const words = q('.nd-foot')?.textContent ?? '';
      if (svc.at.key.version !== before.version || words.includes('version')) read = svc.at.key;
      if (svc.at.key.version !== before.version || svc.at.agent.box !== wasBox) box = undefined;
      agentMode = svc.at.agent.mode!;
    }
    if (!svc.at.closed) check();
  }
  unmountAll();
  return trail.length;
}

afterEach(() => unmountAll());

describe('walks through the form', () => {
  // In blocks, so a failure names a short one.
  it.each(Array.from({ length: 10 }, (_, i) => i))('hold the three rules, block %i', async (block) => {
    let steps = 0;
    for (let i = 0; i < 20; i++) steps += await walk(block * 100 + i, i % 2 === 1);
    expect(steps).toBeGreaterThan(80);
  });
});
