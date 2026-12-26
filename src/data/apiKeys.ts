// AgentBus's own keys (/api/v0/keys, 0.7.3): the person's API keys, the
// cockpit's sign-ins and each agent's own key, in one tree by made_by. A key's
// lines narrow the key above it: a request passes only what the key and every
// key above it allow. allow absent keeps everything above; allow [] keeps
// nothing. Lines change with PATCH and the version read.
//
// Whether the service has this is read from its OpenAPI description
// (takesKeyPolicy), never from a version.
//
// A key's value is in the reply that makes it and nowhere else. It is handed
// to the one dialog that shows it: never kept, never logged, and never in an
// error's words.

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
  // A cockpit sign-in: it holds the key above it in a browser.
  signin?: boolean;
  // On the reply to a change: what in its lines matches nothing now.
  warnings?: string[];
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
  session: string;
}

// GET /api/v0/keys/{id}/made: what a revoke ends, and apart from it what goes on.
export interface KeyMade {
  ends: { keys: ApiKey[]; agents: { id: string; name: string; key_id: string }[]; ons: MadeOn[] };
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
  // Whether the service's keys hold lines. false: no view.
  offered: () => Promise<boolean>;
  list: () => Promise<ApiKey[]>;
  // The key this cockpit calls with.
  me: () => Promise<ApiKey>;
  create: (req: KeyRequest) => Promise<MadeKey>;
  // Rejects with isStale on a 409.
  update: (id: string, version: number, policy: KeyPolicy) => Promise<ApiKey>;
  made: (id: string) => Promise<KeyMade>;
  revoke: (id: string) => Promise<void>;
  // The last 7 days' cost by the key a turn acted with (an agent's) and by the
  // key that started the work (the person's). Absent: a service without costs.
  costs?: (by: 'acting_key' | 'starting_key', from: string) => Promise<CostRow[]>;
}

type Described = { paths?: Record<string, Record<string, unknown>> };

// Whether keys hold lines that change: the description has PATCH on a key,
// what a revoke would end, and the calling key.
export function takesKeyPolicy(openapi: unknown): boolean {
  const p = (openapi as Described | undefined)?.paths;
  return !!(p?.['/api/v0/keys/{id}']?.patch && p['/api/v0/keys/{id}/made']?.get && p['/api/v0/keys/me']?.get);
}

// Whether the service sums costs (GET /api/v0/costs).
export const takesCosts = (openapi: unknown) => !!(openapi as Described | undefined)?.paths?.['/api/v0/costs']?.get;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// The list reply: only rows with an id and a name.
export function apiKeysOf(data: unknown): ApiKey[] {
  const rows = isObject(data) && Array.isArray(data.keys) ? data.keys : [];
  return rows.filter((k): k is ApiKey => isObject(k) && typeof k.id === 'string' && typeof k.name === 'string');
}

// The key a key made from a sign-in acts with: the sign-in holds the key above.
export const actsAs = (k: ApiKey) => (k.signin && k.made_by ? k.made_by : k.id);

// Whether revoking k ends this cockpit's sign-in: k is the key it calls with,
// or one above it.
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

const LEVELS: Record<string, string> = {
  read: 'read',
  write: 'write',
  delete: 'delete',
  send: 'send',
  permissions: 'change permissions',
};

// An action's name in words: startTurn is "start turn".
const actionWords = (a: string) =>
  Object.prototype.hasOwnProperty.call(LEVELS, a) ? LEVELS[a] : a.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();

function objectWords(on: string): string {
  const at = on.indexOf('::');
  if (at < 0) return on;
  const type = on.slice(0, at).toLowerCase();
  const name = on.slice(at + 2).replace(/^"|"$/g, '');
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
  const on = r.on ? ` on ${objectWords(r.on)}` : '';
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

// What a Copy agent's key loses when nobody says its lines (the service's
// policy.CopyLines). A sent policy replaces them, so a narrowed one holds them
// too. It goes when Copy goes.
export const COPY_LINES: readonly PolicyRule[] = [{ action: 'permissions' }, { action: 'applyWorkspace' }];

// p as the service leaves the key of an agent that goes from Direct to Copy (its
// policy.Losing): each Copy line its forbid lines do not hold yet, added.
export function withCopyLines(p: KeyPolicy): KeyPolicy {
  if (p.forbid !== undefined && !Array.isArray(p.forbid)) return p;
  const held = p.forbid ?? [];
  // A line holds another of its action, or of its level, on anything, when it
  // skips nothing the other names.
  const holdsLine = (r: PolicyRule, action: string, level: string) =>
    (r.action === action || r.action === level) && !r.on && (Array.isArray(r.except) ? r.except : []).every((x) => action !== level && !x.includes('::') && x !== action);
  const lost = COPY_LINES.filter((c) => !held.some((r) => holdsLine(r, c.action, c.action === 'applyWorkspace' ? 'write' : c.action)));
  return lost.length ? { ...p, forbid: [...held, ...lost] } : p;
}

// The four switches under "May": a level each, and in one line what it is of
// what an agent asks of AgentBus and of integrations (0.7.4's policy/actions.go).
export const NARROWS = [
  { action: 'permissions', label: 'Change permissions', what: 'Agents, keys, secrets, machines and programs, and adding or removing integrations.' },
  { action: 'send', label: 'Send outside', what: 'Messages and posts through an integration.' },
  { action: 'delete', label: 'Delete', what: 'Discarding or closing copies, removing triggers, taking back messages, and deletes through an integration.' },
  { action: 'write', label: 'Write', what: 'Asking other agents, running commands through AgentBus, applying work, and any write through an integration.' },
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

// The lines the service gives a new agent's key when none are sent: its
// package's, else for Copy its two.
export const linesByDefault = (mode: string, ofPackage: KeyPolicy | undefined): KeyPolicy =>
  ofPackage ?? (mode === 'copy' ? { forbid: [...COPY_LINES] } : {});

const lineText = (r: unknown): string =>
  isObject(r) ? JSON.stringify(Object.keys(r).filter((k) => !(k === 'except' && Array.isArray(r.except) && !r.except.length)).sort().map((k) => [k, r[k]])) : JSON.stringify(r);
const holds = (lines: PolicyRule[], r: PolicyRule) => lines.some((x) => lineText(x) === lineText(r));
const sameLines = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.every((r) => holds(b, r)) && b.every((r) => holds(a, r)) : JSON.stringify(a) === JSON.stringify(b);

// Whether two policies hold the same lines, in any order. allow absent and
// allow [] differ; forbid absent and forbid [] do not.
export const samePolicy = (a: KeyPolicy, b: KeyPolicy) => sameLines(a.allow, b.allow) && sameLines(a.forbid ?? [], b.forbid ?? []);

// What a person did to a key's lines in a form, not saved yet, and never the
// lines that came of it: the switches they set, each with whether it may; or the
// text they typed, with the lines it was typed over.
export type SetLines = { may: Partial<Record<Narrow, boolean>> } | { text: string; over: KeyPolicy };
export const NOTHING_SET: SetLines = { may: {} };
export const anySet = (s: SetLines) => 'text' in s || Object.keys(s.may).length > 0;

// The box of a form: whether the agent will run with none, and what the person
// changed of it here. undefined: nothing.
export interface BoxSet {
  none: boolean;
  set?: boolean;
}

export type FormLines = {
  // The lines as text, as typed or as they are now.
  text: string;
  // The lines without what the person set, but for the box.
  under: KeyPolicy;
  // They typed the lines, and what is under them has changed since.
  moved: boolean;
} & ({ policy: KeyPolicy } | { why: string });

// The lines of a form now, worked out each time from what the person did. base
// is what the key holds, or gets by default. A typed text is the whole of them;
// else they are base, then the box, then the switches set.
export function linesNow(set: SetLines, base: KeyPolicy, box: BoxSet): FormLines {
  const under = box.set === undefined ? base : withNoBox(base, box.set);
  if ('text' in set) return { text: set.text, under, moved: !samePolicy(set.over, base), ...writtenPolicy(set.text) };
  const policy = NARROWS.reduce((p, { action }) => {
    const may = set.may[action];
    return may === undefined ? p : withMay(p, action, may, box.none);
  }, under);
  return { text: policyText(policy), under, moved: false, policy };
}

// set after one more press of a switch: after a text was typed, it edits that.
export function pressMay(set: SetLines, action: Narrow, may: boolean, noBox: boolean): SetLines {
  if (!('text' in set)) return { may: { ...set.may, [action]: may } };
  return editText(set, (p) => withMay(p, action, may, noBox));
}

// set after a press of the box: only a typed text is edited by it, since the
// form holds the box itself.
export const pressBox = (set: SetLines, noBox: boolean): SetLines => ('text' in set ? editText(set, (p) => withNoBox(p, noBox)) : set);

function editText(set: { text: string; over: KeyPolicy }, edit: (p: KeyPolicy) => KeyPolicy): SetLines {
  const read = writtenPolicy(set.text);
  if (!('policy' in read)) return set;
  const next = edit(read.policy);
  return next === read.policy || samePolicy(next, read.policy) ? set : { ...set, text: policyText(next) };
}

// An agent's key's lines in one line: what they take away of what the key
// above it, by its name, may.
export function keyLine(p: KeyPolicy | undefined, above: string | undefined): string {
  if (p && p.allow === undefined) {
    if (samePolicy(p, {})) return `The same as the key above it${above ? `, ${above}` : ''}.`;
    return policyWords(p).slice(1).join(' ');
  }
  return policyWords(p).join(' ');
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
export async function listsEverySession(api: Pick<ApiKeysApi, 'offered' | 'me' | 'list'>): Promise<boolean> {
  try {
    if (!(await api.offered())) return true;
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
