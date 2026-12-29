// Automations (/api/v0/automations, 0.7.6): a written file of steps that runs
// when it is called, on a schedule, or when an agent's turn ends. The cockpit
// adds one from its file or a package, runs it, reads its runs, stops one and
// removes it. The list says when each starts next, what it skipped and its last
// run. The types are the parts of the replies the cockpit shows. A key reads only
// what it may: a name or a time can be missing.
import { clip } from '../utils/format';
import type { KeyPolicy } from './apiKeys';
import type { Ask } from './integrations';
import type { ApiOrigin } from './turns';

export interface Starts {
  schedule?: { every?: string; cron?: string; timezone?: string };
  event?: { event: string; filter?: { agent?: string; session?: string; origin?: { automation: string } } };
  call?: object;
}

export interface AutomationFacts extends OwnStarts {
  name: string;
  version: number;
  title: string;
  summary: string;
  on?: Starts | null;
  added: string;
  // The run that started last. Absent when none did, and when runs_hidden.
  last_run?: RunFacts;
  // The key may not read its runs.
  runs_hidden?: boolean;
}

// What starts one, as it stands now: in the list and in one's answer.
export interface OwnStarts {
  // When its schedule is next due. Absent without a schedule, and once that ended.
  // With one that lives it is absent only when the key may not read it.
  due?: string;
  skipped?: Skipped;
  // What its file says starts it and no longer does.
  ended_starts?: EndedStart[];
}

export interface EndedStart {
  // call: its key has ended, so nothing starts it.
  start: 'schedule' | 'event' | 'call';
  // key_ended, withdrawn or run_stopped. Absent when that is not known.
  reason?: string;
  ended?: string;
}

// The last start skipped, and why.
export interface Skipped {
  due?: string;
  reason: string;
  error?: string;
  times?: number;
}

export interface AutomationInput {
  type?: string;
  description?: string;
  enum?: string[];
  default?: unknown;
}

export interface AutomationInputs {
  properties?: Record<string, AutomationInput>;
  required?: string[];
}

export interface AutomationStep {
  id: string;
  uses: string;
  with?: Record<string, unknown>;
  // Absent: the step written before it. []: none.
  needs?: string[];
}

export interface AutomationFile {
  package: string;
  version: number;
  title?: string;
  description?: string;
  inputs?: AutomationInputs;
  on?: Starts | null;
  steps?: AutomationStep[];
}

export interface AutomationView extends OwnStarts {
  id: string;
  added: string;
  package: AutomationFile;
  with?: Record<string, unknown>;
  // The id of the key it belongs to: the one that added it. Absent when your key
  // may not read that one.
  key?: string;
}

export interface RunFacts {
  id: string;
  automation: string;
  // working, completed, failed or canceled.
  state: string;
  error?: string;
  failed_step?: string;
  started: string;
  ended?: string;
  // What started it: call, step, schedule or event.
  trigger: string;
}

export interface RunStep {
  id: string;
  uses: string;
  // waiting, or as a run's.
  state: string;
  session?: string;
  // The run of another automation it started.
  run?: string;
  result?: string;
  error?: string;
}

export interface RunView extends RunFacts {
  // The session of the turn that started it.
  session?: string;
  due?: string;
  event?: { session?: string; agent?: string };
  // The step that started it, for a run of the trigger step.
  origin?: ApiOrigin;
  steps: RunStep[];
  outputs?: Record<string, unknown>;
}

export interface RunPage {
  runs: RunFacts[];
  // There are older ones.
  more: boolean;
  // The key may not read them, so none shown does not say there are none.
  hidden: boolean;
}

// What is added: a file as text, or a package by its name.
export interface AutomationSource {
  file?: string;
  from?: { package: string };
  with?: Record<string, unknown>;
}

interface PlanNeed {
  name: string;
  // Absent when the key may not know.
  met?: boolean;
}

// The answer to a dry run.
export interface AutomationPlan {
  valid: boolean;
  field?: string;
  error?: string;
  // The file, as the service reads it, valid or not. Absent when it is no file.
  package?: AutomationFile;
  agents?: PlanNeed[];
  integrations?: PlanNeed[];
  // What it asks of the key that adds it, when a schedule or an event starts it.
  lines?: KeyPolicy;
}

export interface AutomationsApi {
  list: () => Promise<AutomationFacts[]>;
  one: (name: string) => Promise<AutomationView>;
  // The newest runs of one automation.
  runs: (limit: number, name: string) => Promise<RunPage>;
  run: (id: string) => Promise<RunView>;
  // key: the same press sent again starts no second run.
  start: (name: string, inputs: Record<string, unknown>, key: string) => Promise<string>;
  stop: (run: string) => Promise<void>;
  remove: (name: string) => Promise<void>;
  check: (of: AutomationSource) => Promise<AutomationPlan>;
  add: (of: AutomationSource) => Promise<AutomationView>;
  packages: () => Promise<{ package: string; title?: string }[]>;
  packageInputs: (name: string) => Promise<AutomationInputs | undefined>;
}

const BASE = '/api/v0/automations';
// The most runs one read answers.
export const MOST_RUNS = 1000;

// Whether the service has automations, by its OpenAPI description.
export function hasAutomations(openapi: unknown): boolean {
  const p = (openapi as { paths?: Record<string, Record<string, unknown>> } | null)?.paths;
  return !!(p?.[BASE]?.get && p[BASE].post && p[`${BASE}/{id}`]?.get && p[`${BASE}/runs/{id}`]?.get);
}

export function automationsApi(ask: Ask): AutomationsApi {
  const at = (name: string) => `${BASE}/${encodeURIComponent(name)}`;
  const runAt = (id: string) => `${BASE}/runs/${encodeURIComponent(id)}`;
  return {
    list: async () => ((await ask('GET', BASE)) as { automations?: AutomationFacts[] }).automations ?? [],
    one: async (name) => (await ask('GET', at(name))) as AutomationView,
    runs: async (limit, name) => {
      const r = (await ask('GET', `${BASE}/runs?limit=${limit}&automation=${encodeURIComponent(name)}`)) as { runs?: RunFacts[]; next_before?: number | null; runs_hidden?: boolean };
      return { runs: r.runs ?? [], more: r.next_before != null, hidden: !!r.runs_hidden };
    },
    run: async (id) => (await ask('GET', runAt(id))) as RunView,
    start: async (name, inputs, key) => ((await ask('POST', `${at(name)}/runs`, { inputs, idempotency_key: key })) as { run: string }).run,
    stop: async (run) => void (await ask('POST', `${runAt(run)}/stop`)),
    remove: async (name) => void (await ask('DELETE', at(name))),
    check: async (of) => (await ask('POST', BASE, { ...of, dry_run: true })) as AutomationPlan,
    add: async (of) => (await ask('POST', BASE, of)) as AutomationView,
    packages: async () => ((await ask('GET', '/api/v0/packages?kind=automation')) as { packages?: { package: string; title?: string }[] }).packages ?? [],
    packageInputs: async (name) => ((await ask('GET', `/api/v0/packages/automation/${encodeURIComponent(name)}`)) as AutomationFile).inputs,
  };
}

// The inputs a file being typed says it takes. None while it cannot be read:
// the service's check says why.
export async function inputsOfFile(text: string): Promise<AutomationInputs | undefined> {
  const { parse } = await import('yaml');
  try {
    const inputs = (parse(text, { logLevel: 'silent', maxAliasCount: 0 }) as AutomationFile | null)?.inputs;
    const props = inputs?.properties;
    if (!props || typeof props !== 'object') return undefined;
    // While it is typed, any part can be of any shape yet.
    return {
      properties: Object.fromEntries(
        Object.entries(props).map(([k, p]) => [k, p && typeof p === 'object' ? { ...p, enum: Array.isArray(p.enum) ? p.enum.map(String) : undefined, description: typeof p.description === 'string' ? p.description : undefined } : {}]),
      ),
      required: Array.isArray(inputs.required) ? inputs.required : [],
    };
  } catch {
    return undefined;
  }
}

// What was typed in the fields of inputs, by name, as the values to send: an
// empty field is one left out, and takes its value from given or its default. A
// switch always shows a value, so with neither it is sent as it shows, off. What
// is not of its input's type goes as typed, and the service says so. So does a
// number a number here cannot hold.
export function inputValues(inputs: AutomationInputs | undefined, typed: Record<string, string | boolean>, given: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, p] of Object.entries(inputs?.properties ?? {})) {
    const v = typed[name] ?? (p.type === 'boolean' && (given[name] ?? p.default) === undefined ? false : undefined);
    if (v === undefined || (typeof v === 'string' && !v.trim())) continue;
    if (typeof v === 'boolean' || !p.type || p.type === 'string') out[name] = v;
    else {
      try {
        const read: unknown = JSON.parse(v);
        out[name] = typeof read === 'number' && !holds(read, v.trim()) ? v : read;
      } catch {
        out[name] = v;
      }
    }
  }
  return out;
}

// A JSON number as decimal digits and a power of ten, without rounding. The
// scale is kept separately, so even a very large exponent need not expand.
function decimal(text: string): string {
  const [, sign, whole, fraction = '', exponent = '0'] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text)!;
  const significant = (whole + fraction).replace(/^0+/, '');
  if (!significant) return '0';
  const digits = significant.replace(/0+$/, '');
  const scale = BigInt(exponent) - BigInt(fraction.length) + BigInt(significant.length - digits.length);
  return sign + digits + 'e' + scale;
}

// Compare what is actually sent, not just the binary float. JSON can write an
// exactly held integer with different decimal digits, round a fraction, or
// write Infinity as null. Let the service refuse a value it cannot receive.
const holds = (n: number, typed: string) => Number.isFinite(n) && decimal(typed) === decimal(JSON.stringify(n));

export const valueText = (v: unknown): string => (typeof v === 'string' ? v : (JSON.stringify(v) ?? ''));

// An automation's name read as words, where only its name is known: gap_scan is
// "Gap scan".
export const nameWords = (name: string): string => {
  const s = name.replaceAll('_', ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

// What a session, or a turn, that a step started is called: "Step scan of Gap
// scan", by the automation's title where the service gives it.
// undefined for any other origin.
export const stepTitle = (o?: { kind: string; automation?: string; step?: string; title?: string }): string | undefined =>
  o?.kind === 'automation' && o.automation && o.step ? `Step ${o.step} of ${o.title ?? nameWords(o.automation)}` : undefined;

const listed = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

const UNITS: Record<string, string> = { m: 'minute', h: 'hour', d: 'day' };
function everyWords(every: string): string {
  const m = /^(\d+)([mhd])$/.exec(every);
  if (!m) return `Every ${every}`;
  return Number(m[1]) === 1 ? `Every ${UNITS[m[2]]}` : `Every ${Number(m[1])} ${UNITS[m[2]]}s`;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// A field that is numbers alone, as those numbers. null: any other shape.
const numbers = (f: string, most: number): number[] | null => {
  const all = f.split(',');
  return all.every((x) => /^\d+$/.test(x) && Number(x) <= most) ? all.map(Number) : null;
};
const two = (n: number) => String(n).padStart(2, '0');

// Five cron fields in words, for the shapes people write. Any other is shown as
// it is written, never guessed at.
export function cronWords(cron: string): string {
  const as = `At cron ${cron}`;
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return as;
  const [min, hour, dom, month, dow] = f;
  if (month !== '*') return as;
  const mins = numbers(min, 59);
  const hours = numbers(hour, 23);
  if (dom === '*' && dow === '*' && hour === '*') {
    const step = /^\*\/(\d+)$/.exec(min);
    // Counted anew each hour, so only an even part of one is "every".
    if (min === '*') return 'Every minute';
    if (step && Number(step[1]) > 0 && 60 % Number(step[1]) === 0) return everyWords(`${Number(step[1])}m`);
    return mins?.length === 1 ? `Every hour at ${two(mins[0])} past` : as;
  }
  if (!mins || !hours || mins.length > 1) return as;
  const at = `at ${listed(hours.map((h) => `${two(h)}:${two(mins[0])}`))}`;
  if (dom === '*' && dow === '*') return `Every day ${at}`;
  if (dom === '*') {
    if (dow === '1-5') return `Every weekday ${at}`;
    const days = numbers(dow, 7);
    return days ? `Every ${listed(days.map((d) => DAYS[d % 7]))} ${at}` : as;
  }
  const days = numbers(dom, 31);
  return days && dow === '*' ? `On day ${listed(days.map(String))} of every month ${at}` : as;
}

const zoneWords = (zone?: string) => (zone ? `, ${zone.split('/').pop()!.replaceAll('_', ' ')}` : '');

// What starts an automation, in words, with the inputs given as it was added
// filled in. One not known is no name to show. undefined when nothing says.
export function startsWords(on: Starts | null | undefined, given: Record<string, unknown>, titleOf: (automation: string) => string, sessionOf: (id: string) => string | undefined): string | undefined {
  const out: string[] = [];
  const s = on?.schedule;
  if (s?.cron) out.push(cronWords(s.cron) + zoneWords(s.timezone));
  else if (s?.every) out.push(everyWords(s.every));
  if (on?.event) {
    const f = on.event.filter;
    const fill = (v?: string) => v?.replace(/\{inputs\.([a-z0-9_]+)\}/g, (all, name: string) => (given[name] === undefined ? all : valueText(given[name])));
    const known = (v?: string) => (v && !v.includes('{') ? v : undefined);
    const agent = known(fill(f?.agent));
    const session = fill(f?.session);
    const from = f?.origin?.automation && (known(fill(f.origin.automation)) ?? '');
    const title = session && sessionOf(session);
    out.push(
      `When ${agent ?? (f?.agent || from !== undefined ? 'an agent' : 'a turn')} finishes${from === undefined ? '' : ` a step of ${from ? titleOf(from) : 'another automation'}`}${session ? (title ? ` in “${title}”` : ' in one session') : ''}`,
    );
  }
  if (on?.call) out.push('When called');
  if (!out.length) return undefined;
  return out.map((w, i) => (i ? lower(w) : w)).join(', or ');
}

const lower = (w: string) => w.charAt(0).toLowerCase() + w.slice(1);
const ENDS: Record<string, string> = {
  key_ended: 'the key it belongs to, or one above it, was removed',
  withdrawn: 'that start was removed',
  run_stopped: 'a run it was added in was stopped',
};
// Each start that has ended, with why, in words. Those that ended for one reason
// are one; a call ends with the key, at no time of its own. say is startsWords for this automation.
export function endedStarts(on: Starts | null | undefined, ended: EndedStart[], say: (on: Starts) => string | undefined): { words: string; at?: string }[] {
  const out: { starts: Starts; reason?: string; at?: string }[] = [];
  for (const e of ended) {
    const same = out.find((x) => x.reason === e.reason && (x.at === e.ended || e.start === 'call' || !x.at));
    const starts = { [e.start]: on?.[e.start] };
    if (same) {
      Object.assign(same.starts, starts);
      same.at ??= e.ended;
    } else out.push({ starts, reason: e.reason, at: e.ended });
  }
  return out.map(({ starts, reason, at }) => {
    const why = ENDS[reason ?? ''];
    return { words: `${say(starts) ?? 'By itself'}${why ? `: ${why}` : ''}`, at };
  });
}

// What starts it still, of what its file says.
export const liveStarts = (on: Starts | null | undefined, ended: EndedStart[] = []): Starts =>
  Object.fromEntries(Object.entries(on ?? {}).filter(([start]) => !ended.some((e) => e.start === start)));

// On one line: what no longer starts it and why, then what still does.
export function endedWords(on: Starts | null | undefined, ended: EndedStart[], say: (on: Starts) => string | undefined): string {
  const live = say(liveStarts(on, ended));
  return [...endedStarts(on, ended, say).map((e) => `No longer starts ${lower(e.words)}.`), live ? `Still starts ${lower(live)}.` : 'Nothing starts it any more.'].join(' ');
}

const SKIPS: Record<string, string> = {
  missed: 'AgentBus was away when it was due',
  overlap: 'its run before had not ended',
  circle: 'the turn that ended was work of its own',
};
// Why its last start was skipped, in words.
export function skipWords(s: Skipped): string {
  const why = SKIPS[s.reason] ?? (s.error || s.reason);
  return (s.times ?? 1) > 1 ? `${why} (${s.times} times in a row)` : why;
}

// A text of the file with its references in words. An input is its value when
// that is known.
function plain(v: unknown, given: Record<string, unknown>): string {
  return valueText(v)
    .replace(/\{(inputs|steps|event)\.([a-z0-9_]+)(?:\.([a-z0-9_]+))?\}/g, (_all, of: string, name: string, field?: string) => {
      if (of === 'inputs') return given[name] === undefined ? `[input ${name}]` : valueText(given[name]);
      return of === 'steps' ? `[${field ?? 'result'} of ${name}]` : `[${name} that finished]`;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

// What a step does, on one line.
export function stepWords(s: AutomationStep, given: Record<string, unknown>, titleOf: (automation: string) => string = nameWords): string {
  const w = s.with ?? {};
  const service = /^([a-z]+)\/(.+)$/.exec(s.uses);
  if (service) return `Uses ${service[2]} of ${service[1]}`;
  if (s.uses === 'ask_agent' && w.agent) {
    // A session it is given is one it goes on in, in every run.
    const on = plain(w.session ?? '', given);
    const where = on && ` in ${on.startsWith('[') ? on : `session ${on}`}`;
    return clip(`Asks ${plain(w.agent, given)}${where}: ${plain(w.prompt ?? '', given)}`, 400);
  }
  if (s.uses === 'run_automation' && w.name) {
    const name = plain(w.name, given);
    // One not known yet is no name to put in words.
    return `Runs ${name.startsWith('[') ? name : titleOf(name)}`;
  }
  if (s.uses === 'call_api') return `Calls ${plain(w.method ?? '', given)} ${plain(w.path ?? '', given)}`;
  return `Uses ${s.uses}`;
}

// What step i waits for.
export function waitWords(steps: AutomationStep[], i: number): string {
  const needs = steps[i].needs ?? (i > 0 ? [steps[i - 1].id] : []);
  return needs.length ? `After ${listed(needs)}` : 'At once';
}

// The inputs an automation runs with when a call gives none: those given as it
// was added, over its defaults.
export function givenInputs(v: Pick<AutomationView, 'package' | 'with'>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, p] of Object.entries(v.package.inputs?.properties ?? {})) {
    const x = v.with?.[name] ?? p.default;
    if (x !== undefined) out[name] = x;
  }
  return out;
}
