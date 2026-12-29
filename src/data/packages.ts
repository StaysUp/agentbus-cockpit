// The catalog (PackagesPage) lists what each package needs. The rest is
// agent packages (DESIGN_packages 5.1, 5.2, 6.1): a named, versioned
// definition an agent can start from. The cockpit lists them, reads one, and
// creates the agent with POST /api/v0/agents {"from": {...}, ...}. The body's
// own fields lie over the package's, so the cockpit sends only what the
// person set or changed. Nothing compares versions afterwards.

import type { KeyPolicy } from './apiKeys';
import { AgentFields } from '../types';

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
  runner?: (HowTo & { name: string })[];
  policy?: KeyPolicy;
}

// One need, with what it is.
export interface Need extends HowTo {
  title: string;
}

export const needsOf = (n: PackageNeeds | undefined): Need[] => [
  ...(n?.secret ? [{ title: 'Token', ...n.secret }] : []),
  ...(n?.runner ?? []).map((r) => ({ title: r.name, ...r })),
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
}

// POST /api/v0/agents with a package: `from` (its name only: control takes
// the version it serves, and refuses any other key), `with` for the
// package's inputs, and only the fields the person set or changed.
export type AgentFromPackage = Partial<AgentFields> & {
  from: { package: string };
  with?: Record<string, string>;
};

// policy is the whole of its key's lines. Absent, the service gives the
// package's.
export type AgentCreate = (AgentFields | AgentFromPackage) & { policy?: KeyPolicy };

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

// The value the package gives a field when the person changes nothing: its
// literal, else its input's default. undefined when it gives none.
export function given(p: AgentPackage, k: keyof AgentSpec): string | undefined {
  const input = inputName(p.spec[k]);
  if (!input) return p.spec[k];
  return p.inputs?.properties?.[input]?.default;
}

// The values the form may start a field on, best first: what the package
// gives, else each value of its input's enum. Empty: the package leaves it
// to the form.
export function startsOf(p: AgentPackage, k: keyof AgentSpec): string[] {
  const g = given(p, k);
  if (g !== undefined) return [g];
  const input = inputName(p.spec[k]);
  return (input && p.inputs?.properties?.[input]?.enum) || [];
}

// The harnesses a package that leaves its harness open takes: null for any.
// undefined: it names one.
export function harnessesOf(p: AgentPackage): string[] | null | undefined {
  const input = inputName(p.spec.harness);
  if (!input) return p.spec.harness === undefined ? null : undefined;
  return p.inputs?.properties?.[input]?.enum ?? null;
}

const SPEC_FIELDS = ['name', 'description', 'harness', 'access', 'model', 'mode'] as const;

// The create body. `fields` is what the form holds now. A field the package
// fixes is sent only when the form differs from it; a field the package
// leaves out is sent when the form holds one. The mode is sent always: a
// create names it. A field the package fills
// from an input goes in `with` under that input's name, so control checks
// it against the input's enum. Any other field the form sends (key_env,
// and fields of later releases) passes through as it is.
export function fromPackageBody(p: AgentPackage, fields: AgentFields): AgentFromPackage {
  const body: AgentFromPackage = { from: { package: p.package } };
  const inputs: Record<string, string> = {};
  const out = body as Record<string, unknown>;
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && !(SPEC_FIELDS as readonly string[]).includes(k)) out[k] = v;
  }
  for (const k of SPEC_FIELDS) {
    const now = (fields[k] ?? '') as string;
    const input = inputName(p.spec[k]);
    if (input) {
      if (now) inputs[input] = now;
      // Omitting the input would bring back the package's default model.
      // An explicit override leaves the choice to the new harness.
      else if (k === 'model' && given(p, k)) body.model = '';
      continue;
    }
    // The form sends trimmed text; a role from YAML ends in a newline.
    const fixed = p.spec[k]?.trim();
    if ((k !== 'mode' || !now) && (fixed === undefined ? now === '' : now === fixed)) continue;
    out[k] = now;
  }
  if (Object.keys(inputs).length) body.with = inputs;
  return body;
}
