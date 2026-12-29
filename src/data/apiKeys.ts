// AgentBus's own keys (/api/v0/keys, 0.7.3): the person's API keys and each
// agent's own key, in one tree by made_by. A cockpit sign-in is no key: it is a
// login of one (KeySignIn, 0.7.7), which a browser holds. A key's
// lines narrow the key above it: a request passes only what the key and every
// key above it allow. allow absent keeps everything above; allow [] keeps
// nothing. Lines change with PATCH and the version read.
//
// A key's value is in the reply that makes it and nowhere else. It is handed
// to the one dialog that shows it: never kept, never logged, and never in an
// error's words.

import type { AgentBox, WorkspaceMode } from '../types';

// One line: an action (a level, or one action such as startTurn or use), the
// object it is on (Type::name; * and ** are patterns), and what it skips.
export interface PolicyRule {
  action: string;
  on?: string;
  except?: string[];
}

export interface KeyPolicy {
  allow?: PolicyRule[];
  forbid?: PolicyRule[];
}

// One key as GET /api/v0/keys lists it: never its value.
export interface ApiKey {
  id: string;
  name: string;
  created?: string;
  last_used?: string;
  // Absent only when what is stored cannot be read: it allows nothing.
  policy?: KeyPolicy;
  version?: number;
  // The key above it; absent for the root key only.
  made_by?: string;
  // The keys above it, the nearest first, the root key last.
  inherits?: string[];
  // An agent's own key: the agent's id. It has no value.
  agent?: string;
  // The agent's turn that asked for it.
  by_turn?: string;
  // On GET /api/v0/keys/me alone: the sign-in the call came through. Absent
  // when the cockpit holds the key itself.
  signin?: KeySignIn;
  // On the reply to a change: what in its lines matches nothing now.
  warnings?: string[];
}

// A cockpit sign-in of a key: a browser that holds a token of its own in place
// of the key's value. It has no lines and owns nothing. Never its token.
export interface KeySignIn {
  id: string;
  // The key it is a sign-in of.
  key: string;
  // The browser and the day, such as "cockpit, Chrome, Dec 9".
  label: string;
  created?: string;
  last_used?: string;
}

// POST /api/v0/keys: a name, and lines if wanted.
export interface KeyRequest {
  name: string;
  policy?: KeyPolicy;
}

// The reply that makes a key: its value, this once.
export interface MadeKey extends ApiKey {
  key: string;
}

export interface OpenTurn {
  id: string;
  session: string;
  agent?: string;
  state: string;
  asked: string;
}

export interface MadeOn {
  id: string;
  event: string;
  // The automation it starts.
  automation?: string;
  session: string;
}

// GET /api/v0/keys/{id}/made: what a revoke ends, and apart from it what goes on.
// automations are names. signins
// counts the browsers signed out with it.
export interface KeyMade {
  ends: { keys: ApiKey[]; agents: { id: string; name: string; key_id: string }[]; automations: string[]; ons: MadeOn[]; signins: number };
  goes_on: { turns: OpenTurn[]; ons: MadeOn[] };
}

// One row of GET /api/v0/costs: what a key's or an agent's calls cost.
export interface CostRow {
  // Absent on the row of the calls the record names no key or agent for.
  id?: string;
  name?: string;
  // The agent was removed, or the key or one above it revoked.
  removed?: boolean;
  // null when unknown, never 0 for it. cost_complete false: it is a lower bound.
  cost_usd: number | null;
  cost_complete: boolean;
  calls: number;
  not_counted_calls: number;
  // By model and why: no_price, no_usage or partial (its known part is in
  // cost_usd).
  not_counted: { model?: string; why: string; calls: number }[];
}

// A 409 to a change: someone changed the key since it was read.
export interface StaleKey {
  words: string;
  version: number;
}
export const isStale = (e: unknown): e is Error & { stale: StaleKey } => !!(e as { stale?: unknown } | null)?.stale;

// What the API keys view needs from its source.
export interface ApiKeysApi {
  list: () => Promise<ApiKey[]>;
  // The key this cockpit calls with.
  me: () => Promise<ApiKey>;
  create: (req: KeyRequest) => Promise<MadeKey>;
  // Rejects with isStale on a 409.
  update: (id: string, version: number, policy: KeyPolicy) => Promise<ApiKey>;
  made: (id: string) => Promise<KeyMade>;
  revoke: (id: string) => Promise<void>;
  // A key's sign-ins, and the end of one: for the key itself or one above it.
  signIns: (id: string) => Promise<KeySignIn[]>;
  endSignIn: (id: string, signIn: string) => Promise<void>;
  // The last 7 days' cost by the key a turn acted with (an agent's) and by the
  // key that started the work (the person's).
  costs?: (by: 'acting_key' | 'starting_key', from: string) => Promise<CostRow[]>;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// The list reply: only rows with an id and a name.
export function apiKeysOf(data: unknown): ApiKey[] {
  const rows = isObject(data) && Array.isArray(data.keys) ? data.keys : [];
  return rows.filter((k): k is ApiKey => isObject(k) && typeof k.id === 'string' && typeof k.name === 'string');
}

// Whether the key me may end k, and k's sign-ins: k is me, or below it. Any
// other is refused.
export const mayEnd = (k: ApiKey, me: string | undefined) => !!me && (k.id === me || (k.inherits ?? []).includes(me));

// Whether revoking k signs this cockpit out: k is the key it calls with, or one
// above it.
export const endsMe = (k: ApiKey, me: ApiKey | null) => !!me && (me.id === k.id || (me.inherits ?? []).includes(k.id));

// The keys as a tree, by made_by: each with the keys made from it. A key whose
// maker is not listed is a top.
export interface KeyNode {
  k: ApiKey;
  below: KeyNode[];
}
export function keyTree(all: ApiKey[]): KeyNode[] {
  const ids = new Set(all.map((k) => k.id));
  const of = (id: string | undefined, seen: Set<string>): KeyNode[] =>
    all.filter((k) => (id === undefined ? !k.made_by || !ids.has(k.made_by) : k.made_by === id) && !seen.has(k.id)).map((k) => ({ k, below: of(k.id, new Set([...seen, k.id])) }));
  return of(undefined, new Set());
}

// The lines a person wrote: a JSON object of allow and forbid. null with why
// when it is not one. The service checks each line and names what it refuses.
export function writtenPolicy(text: string): { policy: KeyPolicy } | { why: string } {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { why: 'This is not JSON yet.' };
  }
  if (!isObject(v)) return { why: 'This is not a JSON object yet.' };
  const other = Object.keys(v).filter((k) => k !== 'allow' && k !== 'forbid');
  if (other.length) return { why: `A key holds allow and forbid only, not ${other.join(', ')}.` };
  return { policy: v as KeyPolicy };
}

// A key's lines as the editor shows them: allow absent stays absent.
export const policyText = (p: KeyPolicy | undefined) => JSON.stringify(p ?? {}, null, 2);

const WORDS: Record<string, string> = {
  read: 'read',
  write: 'write',
  delete: 'delete',
  send: 'send',
  permissions: 'change permissions',
  registerOn: 'set a schedule or a watch',
};

// An action's name in words: startTurn is "start turn".
const actionWords = (a: string) =>
  Object.prototype.hasOwnProperty.call(WORDS, a) ? WORDS[a] : a.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();

function objectWords(on: string): string {
  const at = on.indexOf('::');
  if (at < 0) return on;
  const type = on.slice(0, at).toLowerCase();
  const name = on.slice(at + 2).replace(/^"|"$/g, '');
  // One that has no name yet.
  if (!name) return `a new ${type}`;
  if (name === '*' || name === '**') return `every ${type}`;
  return /\*/.test(name) ? `every ${type} matching ${name}` : `${type} ${name}`;
}

const skipWords = (x: string) => (x.includes('::') ? objectWords(x) : actionWords(x));

function ruleWords(r: PolicyRule): string {
  // A line of a shape the cockpit does not know is shown as it is, never left
  // out: a line not shown reads as a line not there.
  const known =
    isObject(r) &&
    typeof r.action === 'string' &&
    (r.on === undefined || typeof r.on === 'string') &&
    (r.except === undefined || (Array.isArray(r.except) && r.except.every((x) => typeof x === 'string'))) &&
    Object.keys(r).every((k) => k === 'action' || k === 'on' || k === 'except');
  if (!known) return JSON.stringify(r);
  // What makes a new thing says so itself.
  const on = r.on && !(r.on.endsWith('::') && /^create|^registerOn$/.test(r.action)) ? ` on ${objectWords(r.on)}` : '';
  const except = r.except?.length ? ` (except ${r.except.map(skipWords).join(', ')})` : '';
  return `${actionWords(r.action)}${on}${except}`;
}

const listed = (words: string[], last: string) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`;

// A key's own lines in plain words. allow absent and allow [] read apart: the
// first keeps what the key above allows, the second allows nothing.
export function policyWords(p: KeyPolicy | undefined): string[] {
  if (!p) return ["Its lines cannot be read, so it allows nothing."];
  const out: string[] = [];
  if (p.allow === undefined) out.push('Keeps everything the keys above it allow.');
  else if (!Array.isArray(p.allow)) out.push(`Allows ${JSON.stringify(p.allow)}.`);
  else if (p.allow.length === 0) out.push('Allows nothing.');
  else out.push(`Allows only: ${listed(p.allow.map(ruleWords), 'and')}.`);
  if (Array.isArray(p.forbid) && p.forbid.length) out.push(`May not ${listed(p.forbid.map(ruleWords), 'or')}.`);
  else if (p.forbid !== undefined && !Array.isArray(p.forbid)) out.push(`Forbids ${JSON.stringify(p.forbid)}.`);
  return out;
}

// A key's own lines as two values, for a row's columns: what it may do, and
// what it may not.
export function policyParts(p: KeyPolicy | undefined): { allow: string; forbid?: string } {
  const part = (v: unknown): string | undefined => {
    if (v === undefined) return undefined;
    if (!Array.isArray(v)) return JSON.stringify(v);
    return v.map(ruleWords).join(', ');
  };
  return { allow: (part(p?.allow) ?? 'all its maker may') || 'nothing', forbid: part(p?.forbid) || undefined };
}

// The four switches under "May": a level each, and in one line what it is of
// what an agent asks of AgentBus and of integrations (0.7.4's policy/actions.go).
export const NARROWS = [
  { action: 'permissions', label: 'Change permissions', what: 'Agents, keys, secrets, machines and tools, and adding or removing integrations.' },
  { action: 'send', label: 'Send outside', what: 'Messages and posts through an integration.' },
  { action: 'delete', label: 'Delete', what: 'Removing triggers, taking back messages, and deletes through an integration.' },
  { action: 'write', label: 'Write', what: 'Asking other agents, running commands through AgentBus, and any write through an integration.' },
] as const;

export type Narrow = (typeof NARROWS)[number]['action'];

const skips = (r: PolicyRule): string[] => r.except ?? [];
// Whether r forbids a whole level: on anything, but for what it skips.
const onAnything = (r: unknown, action: string): r is PolicyRule =>
  isObject(r) &&
  r.action === action &&
  Object.keys(r).every((k) => k === 'action' || k === 'except') &&
  (r.except === undefined || (Array.isArray(r.except) && r.except.every((x) => typeof x === 'string')));
const isBox = (x: string) => x === 'box' || x === 'Box::none';

// Whether switches can stand for p. An allow list, and a forbid of a shape the
// cockpit cannot read, are read and changed as lines alone.
export const hasSwitches = (p: KeyPolicy) => p.allow === undefined && (p.forbid === undefined || Array.isArray(p.forbid));

const levelLines = (p: KeyPolicy, action: Narrow) => (p.forbid ?? []).filter((r) => onAnything(r, action));

// Whether a switch is on: no line forbids its whole level.
export const mayDo = (p: KeyPolicy, action: Narrow): boolean => levelLines(p, action).length === 0;

// What a level that is off still allows, in words: what each of its lines
// skips. The box has its own switch.
export const offExcept = (p: KeyPolicy, action: Narrow): string => {
  const [first, ...more] = levelLines(p, action).map(skips);
  return (first ?? []).filter((x) => !isBox(x) && more.every((m) => m.includes(x))).map(skipWords).join(', ');
};

// The forbid lines no switch stands for, in words.
export const alsoMayNot = (p: KeyPolicy): string =>
  (p.forbid ?? []).filter((r) => !NARROWS.some((n) => onAnything(r, n.action))).map(ruleWords).join(', ');

const withForbid = (p: KeyPolicy, forbid: PolicyRule[]): KeyPolicy => {
  const { forbid: _was, ...rest } = p;
  return forbid.length ? { ...rest, forbid } : rest;
};

// p with one switch set, and no other line touched. On takes the level's lines
// out. Off leaves one, for all of the level; noBox: the agent runs with no box,
// which is an action of permissions, so that line skips it. Where p has no
// switches, one set before still takes away and never adds.
export function withMay(p: KeyPolicy, action: Narrow, may: boolean, noBox: boolean): KeyPolicy {
  if (may ? !hasSwitches(p) : p.forbid !== undefined && !Array.isArray(p.forbid)) return p;
  const others: PolicyRule[] = (p.forbid ?? []).filter((r) => !onAnything(r, action));
  if (may) return withForbid(p, others);
  const at = (p.forbid ?? []).findIndex((r) => onAnything(r, action));
  const off: PolicyRule = action === 'permissions' && noBox ? { action, except: ['box'] } : { action };
  others.splice(at < 0 ? others.length : at, 0, off);
  return withForbid(p, others);
}

// p for an agent that starts, or stops, running with no box. A forbid on
// permissions that does not skip box refuses each such turn. Lines that come out
// the same are one.
export function withNoBox(p: KeyPolicy, noBox: boolean): KeyPolicy {
  if (!Array.isArray(p.forbid)) return p;
  const forbid = p.forbid.map((r) => {
    if (!onAnything(r, 'permissions') || skips(r).some(isBox) === noBox) return r;
    const rest = noBox ? [...skips(r), 'box'] : skips(r).filter((x) => !isBox(x));
    return rest.length ? { action: r.action, except: rest } : { action: r.action };
  });
  return { ...p, forbid: forbid.filter((r, i) => forbid.findIndex((x) => lineText(x) === lineText(r)) === i) };
}

const lineText = (r: unknown): string =>
  isObject(r) ? JSON.stringify(Object.keys(r).filter((k) => !(k === 'except' && Array.isArray(r.except) && !r.except.length)).sort().map((k) => [k, r[k]])) : JSON.stringify(r);
const holds = (lines: PolicyRule[], r: PolicyRule) => lines.some((x) => lineText(x) === lineText(r));
const sameLines = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.every((r) => holds(b, r)) && b.every((r) => holds(a, r)) : JSON.stringify(a) === JSON.stringify(b);

// Whether two policies hold the same lines, in any order. allow absent and
// allow [] differ; forbid absent and forbid [] do not.
export const samePolicy = (a: KeyPolicy, b: KeyPolicy) => sameLines(a.allow, b.allow) && sameLines(a.forbid ?? [], b.forbid ?? []);

// What an agent asks for of the box, and its mode: what the box does to its lines.
export interface BoxAt {
  box: AgentBox;
  mode: WorkspaceMode | '';
}

// Whether its turns run with no box: a copy keeps the box.
export const boxless = (at: BoxAt) => at.box === 'none' && at.mode !== 'copy';

// What a change of the box does to lines that were right for was: true, a line on
// permissions skips the box; false, none does; undefined, nothing. Off counts once
// its turns have no box, and On once it asks for none, never by the mode alone.
export const boxChange = (was: BoxAt, now: BoxAt): boolean | undefined =>
  boxless(now) && !boxless(was) ? true : was.box && !now.box ? false : undefined;

// What a person did to a key's lines in a form, not saved yet, and never the
// lines that came of it: the text they typed, as typed, with the lines it was typed
// over and the box it was typed under; and the switches they set since, each with
// whether it may.
export interface SetLines {
  typed?: { text: string; over: KeyPolicy; at: BoxAt };
  may: Partial<Record<Narrow, boolean>>;
}
export const NOTHING_SET: SetLines = { may: {} };
export const anySet = (s: SetLines) => !!s.typed || Object.keys(s.may).length > 0;

export type FormLines = {
  // The lines as text, as typed or as they are now.
  text: string;
  // The lines without what the person set, but for the box.
  under: KeyPolicy;
  // They typed the lines, and what is under them has changed since.
  moved: boolean;
} & ({ policy: KeyPolicy } | { why: string });

// Lines, and the box they are right for.
export interface LinesAt {
  policy: KeyPolicy;
  at: BoxAt;
}

// The lines of a form now, worked out each time from what was there (base) and what
// the person chose: the typed text, else base; then the box's change since; then the
// switches. With no change since it was typed, a text is the same to the letter.
export function linesNow(set: SetLines, base: LinesAt, now: BoxAt): FormLines {
  const boxed = (p: KeyPolicy, was: BoxAt) => {
    const to = boxChange(was, now);
    return to === undefined ? p : withNoBox(p, to);
  };
  const { typed } = set;
  const under = boxed(base.policy, base.at);
  const moved = !!typed && !samePolicy(typed.over, base.policy);
  const read = typed ? writtenPolicy(typed.text) : base;
  if (typed && 'why' in read) return { text: typed.text, under, moved, why: read.why };
  const from = (read as { policy: KeyPolicy }).policy;
  const policy = NARROWS.reduce(
    (p, { action }) => {
      const may = set.may[action];
      return may === undefined ? p : withMay(p, action, may, now.box !== '' && now.mode !== 'copy');
    },
    boxed(from, typed?.at ?? base.at),
  );
  return { text: typed && samePolicy(policy, from) ? typed.text : policyText(policy), under, moved, policy };
}

// Whether a key's own lines leave it every session to read. A line of a shape
// the cockpit cannot tell counts as one that hides some.
export function readsEverySession(p: KeyPolicy | undefined): boolean {
  if (!p) return false;
  const reads = (r: PolicyRule) => isObject(r) && (r.action === 'read' || r.action === 'listSessions');
  const all = (r: PolicyRule) => reads(r) && !r.except?.length && (r.on === undefined || /^(Session::)?\*\*?$/.test(r.on));
  const elsewhere = (r: PolicyRule) => typeof r.on === 'string' && /^\w+::/.test(r.on) && !r.on.startsWith('Session::');
  const hides = (r: PolicyRule) => !isObject(r) || typeof r.action !== 'string' || ((reads(r) || r.action.includes('*')) && !elsewhere(r));
  if (p.allow !== undefined && !(Array.isArray(p.allow) && p.allow.some(all))) return false;
  return p.forbid === undefined || (Array.isArray(p.forbid) && !p.forbid.some(hides));
}

// Whether the key a cockpit calls with lists every session: neither it nor a
// key above it hides one. What cannot be read is a no.
export async function listsEverySession(api: Pick<ApiKeysApi, 'me' | 'list'>): Promise<boolean> {
  try {
    const me = await api.me();
    const above = me.inherits?.length ? await api.list() : [];
    return [me, ...(me.inherits ?? []).map((id) => above.find((k) => k.id === id))].every((k) => readsEverySession(k?.policy));
  } catch {
    return false;
  }
}

// What a 403 a policy gave carries: the line that refused, with its key.
// Any other refusal has no rule.
export const ruleOf = (body: unknown): string | undefined => {
  const r = isObject(body) ? body.rule : undefined;
  return typeof r === 'string' && r ? r : undefined;
};

// A refusal's words: the service's own, which name the key, then the line of
// that key that refused, when the words do not hold it.
export function refusalWords(body: unknown): string | undefined {
  const b = isObject(body) ? body : {};
  const words = b.error ?? b.message;
  if (typeof words !== 'string' || !words) return undefined;
  const rule = ruleOf(body);
  return rule && !words.includes(rule) ? `${words} The line: ${rule}.` : words;
}

// The id of a key in the service's words. mode_copy, in a record from 0.7.3, is
// none.
export const KEY_ID = /\bkey_[0-9a-f]{16}\b/;

// The one refusal that is about the key and not about what was asked: its
// lines, or a key's above it, cannot be read. It is refused everything.
export const holdsNoPolicy = (rule: string) => /\bholds no policy\b/.test(rule);
