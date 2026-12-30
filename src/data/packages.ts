// The catalog (PackagesPage) lists what each package needs. The rest is
// agent packages (DESIGN_packages 5.1, 5.2, 6.1): a named, versioned
// definition an agent is made from. The cockpit lists them, reads one or checks a
// file, and creates the agent with POST /api/v0/agents {"from": {...}, ...}. The
// body's own fields lie over the package's, so the cockpit sends only what the
// person set or changed. Nothing compares versions afterwards.

import type { AgentFields } from '../types';
import { DEFAULT_AGENT_MODE } from './agentMode';
import type { KeyPolicy } from './apiKeys';
import { inputValues } from './automations';

// How to meet a need, and whether it is met now, in the service's words. how
// is the long text agents read; short is one line for a person, and url where
// the step happens, when that is outside AgentBus. A package may have neither.
interface HowTo {
  how: string;
  short?: string;
  url?: string;
  // Absent for a caller who may not know.
  met?: boolean;
}

// What a package needs. policy is the lines an agent made from it gets on its
// key.
export interface PackageNeeds {
  secret?: HowTo;
  // A machine's: a thing by name, with the versions that will do when only some
  // will, or an operating system, as Go names it.
  runner?: (HowTo & { name?: string; version?: string; os?: string })[];
  policy?: KeyPolicy;
}

// One need, with what it is.
export interface Need extends HowTo {
  title: string;
}

const OS_WORD: Record<string, string> = { linux: 'Linux', darwin: 'macOS', windows: 'Windows' };
const runnerTitle = (r: { name?: string; version?: string; os?: string }) =>
  r.name ? [r.name, r.version].filter(Boolean).join(' ') : r.os ? (OS_WORD[r.os] ?? r.os) : 'A machine';

export const needsOf = (n: PackageNeeds | undefined): Need[] => [
  ...(n?.secret ? [{ title: 'Token', ...n.secret }] : []),
  ...(n?.runner ?? []).map((r) => ({ title: runnerTitle(r), ...r })),
];

// The kinds Add can make, in Library's order.
export const PACKAGE_KINDS = ['agent', 'automation', 'tool', 'integration'] as const;
export type PackageKind = (typeof PACKAGE_KINDS)[number];

// One row of GET /api/v0/packages that Add can make.
export interface CatalogPackage {
  kind: PackageKind;
  package: string;
  title: string;
  summary: string;
  version: number;
  needs: PackageNeeds;
}

// The list reply's packages of those kinds. Any other kind, such as a policy,
// is left out.
export function catalogOf(data: unknown): CatalogPackage[] {
  const rows = (data as { packages?: unknown } | null)?.packages;
  if (!Array.isArray(rows)) return [];
  return (rows as (Partial<CatalogPackage> | null)[]).flatMap((p) =>
    p && typeof p.package === 'string' && p.kind && PACKAGE_KINDS.includes(p.kind)
      ? [{ kind: p.kind, package: p.package, title: p.title || p.package, summary: p.summary ?? '', version: num(p.version), needs: p.needs ?? {} }]
      : [],
  );
}

// One row of GET /api/v0/packages?kind=agent (PackageFacts): facts only,
// with the first line of the description as summary.
export interface PackageSummary {
  kind: string;
  package: string;
  title?: string;
  summary?: string;
  version: number;
  source?: string;
  uses?: string[];
  // Why no machine has all it needs, in the service's words (0.7.8). Absent when one
  // has, from an older service, and for a package that lets a person pick its harness.
  runnerWhy?: string;
}

// One input of a package: a string, maybe from a fixed list, maybe with a
// value it takes when none is given.
export interface PackageInput {
  type?: string;
  description?: string;
  enum?: string[];
  default?: string;
}

// The agent fields a package's spec may give. A value is a literal or
// "$inputs.<name>", which the caller fills through `with`.
export type AgentSpec = Partial<Record<'name' | 'description' | 'harness' | 'access' | 'model' | 'mode', string>>;

// GET /api/v0/packages/agent/{id}: the whole package (packages.Package).
// Its own description is the whole text; the list sends only its first line.
export interface AgentPackage {
  kind: string;
  package: string;
  version: number;
  title?: string;
  description?: string;
  inputs?: { type?: string; properties?: Record<string, PackageInput>; required?: string[] };
  uses?: string[];
  // The lines an agent made from it gets on its key, when it lists any.
  needs?: Pick<PackageNeeds, 'policy'>;
  spec: AgentSpec;
  source?: string;
}

// Where an agent came from, on the created event and on the agent. Read-only.
export interface MadeFrom {
  package: string;
  version: number;
  // file: made from a file, also when its name is a listed package's (0.7.8).
  source?: string;
}

// What an agent is made from: a listed package, or one of the person's own with the
// text of its file.
export interface PackageSource {
  pkg: AgentPackage;
  file?: string;
}

// The answer to a check of a file: the package as the service reads it, or why not.
export type PackageChecked = { pkg: AgentPackage } | { error: string };

// POST /api/v0/agents: `from` (a package's name only: control takes the version it
// serves, and refuses any other key) or `file` (a package's text), `with` for the
// package's inputs, and only the fields the person set or changed. policy is the
// whole of its key's lines. Absent, the service gives the package's.
export type AgentCreate = Partial<Omit<AgentFields, 'harness'>> & {
  with?: Record<string, unknown>;
  policy?: KeyPolicy;
} & ({ from: { package: string } } | { file: string });

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

// The list reply: {"packages": [...]}. Only agent rows of a usable shape.
export function packagesOf(data: unknown): PackageSummary[] {
  const rows = (data as { packages?: unknown })?.packages;
  if (!Array.isArray(rows)) return [];
  const out: PackageSummary[] = [];
  for (const r of rows) {
    const raw = (r ?? {}) as Record<string, unknown>;
    const name = str(raw.package);
    const version = num(raw.version);
    if (!name || isNaN(version) || raw.kind !== 'agent') continue;
    out.push({
      kind: 'agent',
      package: name,
      title: str(raw.title),
      summary: str(raw.summary),
      version,
      source: str(raw.source),
      uses: Array.isArray(raw.uses) ? raw.uses.filter((u): u is string => typeof u === 'string') : undefined,
      runnerWhy: str((raw.needs as { runner_why?: unknown } | undefined)?.runner_why),
    });
  }
  return out;
}

// The read reply: the package itself.
export function packageOf(data: unknown): AgentPackage {
  const raw = (data ?? {}) as Record<string, unknown>;
  const name = str(raw.package);
  const version = num(raw.version);
  if (!name || isNaN(version)) throw new Error('agentbus sent a package with no name or version');
  const spec: AgentSpec = {};
  const rawSpec = (raw.spec ?? {}) as Record<string, unknown>;
  for (const k of ['name', 'description', 'harness', 'access', 'model', 'mode'] as const) {
    const v = str(rawSpec[k]);
    if (v !== undefined) spec[k] = v;
  }
  const inputs = raw.inputs && typeof raw.inputs === 'object' ? (raw.inputs as AgentPackage['inputs']) : undefined;
  return {
    kind: str(raw.kind) ?? 'agent',
    package: name,
    version,
    title: str(raw.title),
    description: str(raw.description),
    inputs,
    uses: Array.isArray(raw.uses) ? raw.uses.filter((u): u is string => typeof u === 'string') : undefined,
    needs: (raw.needs as PackageNeeds | undefined)?.policy ? { policy: (raw.needs as PackageNeeds).policy } : undefined,
    spec,
    source: str(raw.source),
  };
}

// The reply to POST /api/v0/packages/check, for a file an agent is to be made from.
export function checkedOf(data: unknown): PackageChecked {
  const raw = (data ?? {}) as Record<string, unknown>;
  if (raw.valid !== true) return { error: str(raw.error) ?? 'The file is not a package.' };
  const pkg = packageOf(raw.package);
  // The check takes a package of any kind.
  return pkg.kind === 'agent' ? { pkg } : { error: `kind: ${pkg.kind} makes no agent` };
}

// The `from` an agent carries, when it has a usable one.
export function madeFromOf(a: { from?: unknown }): MadeFrom | null {
  const f = a.from as { package?: unknown; version?: unknown } | undefined;
  if (!f || typeof f.package !== 'string' || !f.package) return null;
  return { package: f.package, version: typeof f.version === 'number' ? f.version : NaN };
}

// "$inputs.harness" names input "harness"; a literal names none.
export function inputName(v: string | undefined): string | null {
  const m = v ? /^\$inputs\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(v) : null;
  return m ? m[1] : null;
}

// The value the package gives a field: its literal, else what was typed for its
// input, else that input's default. undefined when it gives none.
export function given(p: AgentPackage, k: keyof AgentSpec, typed: Record<string, string | boolean> = {}): string | undefined {
  const input = inputName(p.spec[k]);
  if (!input) return p.spec[k];
  const now = typed[input];
  return typeof now === 'string' && now.trim() ? now : p.inputs?.properties?.[input]?.default;
}

const LAID_OVER = ['name', 'description', 'access', 'model'] as const;

// The create body: what the agent is made from, the inputs that were filled in, and
// each field of now that is not what the package gives. The harness is the package's
// alone. A create needs a mode, so one is sent for a package without.
export function createBody(
  { pkg, file }: PackageSource,
  typed: Record<string, string | boolean>,
  now: Record<(typeof LAID_OVER)[number], string>,
): AgentCreate {
  const body: AgentCreate = file === undefined ? { from: { package: pkg.package } } : { file };
  const inputs = inputValues(pkg.inputs, typed);
  if (Object.keys(inputs).length) body.with = inputs;
  for (const k of LAID_OVER) {
    // The form sends trimmed text; a role from YAML ends in a newline.
    const value = now[k].trim();
    if (value !== (given(pkg, k, typed) ?? '').trim()) body[k] = value;
  }
  if (given(pkg, 'mode', typed) === undefined) body.mode = DEFAULT_AGENT_MODE;
  return body;
}
