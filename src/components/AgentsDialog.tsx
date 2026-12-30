import { anySet, ApiKey, ApiKeysApi, isStale, KeyPolicy, linesNow, NOTHING_SET, policyWords, samePolicy, SetLines } from '../data/apiKeys';
import { AgentKey, notListed, useAgentKey } from './ApiKeys';
import React, { useEffect, useId, useRef, useState } from "react";
import { Button, Combo, ComboChoice, FieldLabel, Seg, Select } from "./Controls";
import { Dialog, DialogActions, DialogBody } from "./Dialog";
import { KeyLinks, Loading, Notice, WithCode } from "./Notice";
import { accessHelp, accessLabel, AGENT_HELP, harnessName, IN_FOLDER, KEPT, PRODUCT } from "../words";
import { agentMode, DEFAULT_AGENT_MODE } from "../data/agentMode";
import { loginToBe } from "../data/agentHome";
import { AccessOption, AgentFields, Harness, ModelList, RunnerInfo, SavedAgent, SecretStatus } from "../types";
import { Status } from "./Icons";
import { MODEL_KEYS, modelKeyLabel, modelSecret } from "../data/modelKeys";
import { CHANGED_ELSEWHERE, SecretField, SecretSave } from "./SecretField";
import { ineligibleWords, ownSignIn, usesOwnLogin } from "./SignInDot";
import { OPENROUTER_EMPTY, orderModels } from "../data/openRouterModels";
import { AgentCreate, AgentPackage, createBody, given, madeFromOf, PackageChecked, PackageSource, PackageSummary } from "../data/packages";
import { InputFields, Typed } from "./AutomationForms";
import { MadeFrom, usePackages } from "./PackagePicker";
import { readRoleFile, readText } from "../data/roleFile";

// The New agent form, and the same form to edit a saved agent: one flat form, each
// choice above what depends on it, and what it reveals right under it, so a choice
// never changes what is above it. A new agent is made from a package, one of the list
// or a file of the person's own, so the form starts with it and its inputs; on edit
// with the harness. Then Name (the package's until the person types one), Access (only
// what the harness offers) with what is wrong with it, Model, Description, Setup and
// what its key may. Its mode (data/agentMode.ts) is no choice, so Setup is one line
// that says where a Direct one works. Its box and its home are AgentBus's to decide:
// the form neither offers nor sends them, so a saved agent keeps its own. Only what
// works is offered: an access the service marks not available is left out. Its
// help follows the one rule of PRINCIPLES (words.ts AGENT_HELP). The agents themselves
// are listed in the left column
// (AgentsColumn), which edits and removes them.

interface AgentsDialogProps {
  loadHarnesses: () => Promise<Harness[]>;
  createAgent: (f: AgentCreate) => Promise<SavedAgent>;
  updateAgent: (id: string, f: AgentFields) => Promise<SavedAgent>;
  onClose: () => void;
  // The agent to edit; absent, the form makes a new one.
  edit?: SavedAgent;
  // Called after a save, with the agent as the service answered it.
  onChanged?: (a: SavedAgent) => void;
  // What was typed, held for the form while another page is open (API keys, from
  // a refusal's link): a form opened with one goes on from it.
  kept?: React.RefObject<AgentDraft | null>;
  // The saved agents: a name one of them has is not suggested.
  agents?: SavedAgent[];
  // The secrets control keeps (GET /api/v0/secrets): whether the key of an
  // agent on OpenRouter or a vendor's API key is set. Absent: nothing is said
  // of it. saveSecret saves one that is not, as the Models page does.
  secrets?: SecretStatus[] | null;
  saveSecret?: Pick<SecretSave, "put" | "onSaved" | "onStale">;
  // The machines and what each reports of its CLIs' own logins, for an agent
  // whose turns use the tool's own login on the machine.
  machines?: RunnerInfo[];
  // The agent on edit was changed elsewhere since the form opened.
  stale?: boolean;
  // The models a harness's access can use now (GET /api/v0/harnesses/<h>/
  // models), offered beside the harness's own. For OpenRouter this is the
  // AgentBus catalogue (control fetches OpenRouter server-side). Absent: only
  // the harness's own model ids; typing an id still works.
  loadModels?: (harness: string, access: string, refresh?: boolean) => Promise<ModelList>;
  // The agent packages a new agent is made from, one read whole (PackagePicker), and
  // the check of a file. Absent: from a source without them.
  loadPackages?: () => Promise<PackageSummary[]>;
  readPackage?: (name: string) => Promise<AgentPackage>;
  checkPackage?: (file: string) => Promise<PackageChecked>;
  // AgentBus's own keys: the agent's key's lines and what it inherits.
  // Absent: from a source without them.
  keys?: ApiKeysApi;
}

export interface AgentDraft {
  form: FormState;
  made: PackageSource | null;
  onFile: boolean;
  file: string;
}

// What a harness, an access and a model are called on screen.
// An access is named by accessLabel, the same for every harness; one the
// cockpit does not name (a provider, such as xai) shows as the API gives it;
// a missing one shows as nothing.
export const accessText = (a: { access?: string; key_env?: string }): string =>
  !a.access
    ? ""
    : a.access === "openrouter" && a.key_env && a.key_env !== "OPENROUTER_API_KEY"
      ? `${accessLabel(a.access)} · ${a.key_env}`
      : accessLabel(a.access);

export function agentLine(a: SavedAgent, harnesses?: Harness[]): string {
  const h = harnesses?.find((x) => x.name === a.harness);
  // A part with no value is left out, never shown as "undefined".
  return [harnessName(a.harness, h?.label), a.model || "default model", accessText(a)].filter((x) => !!x).join(" · ");
}

// agentTip is what each part of an agent's line is, on hover over the line, one
// part to a row. The line may be the agent's own name, which is often made of the
// same parts ("Claude Code · opus · Subscription"); any other name is said first.
export function agentTip(a: SavedAgent, harnesses?: Harness[], line = a.name): string {
  const tool = harnessName(a.harness, harnesses?.find((x) => x.name === a.harness)?.label);
  const access = accessText(a);
  const parts = [tool, a.model, access, ...access.split(" · "), "default model"];
  return [
    !line.split(" · ").every((x) => parts.includes(x)) && `${line}: the agent`,
    `${tool}: the tool that runs it`,
    a.model ? `${a.model}: its model` : `default model: ${tool} picks it`,
    access && a.access !== "none" && `${access}: ${accessHelp(a.access)}`,
  ].filter(Boolean).join("\n");
}

interface FormState {
  harness: string;
  access: string;
  model: string;
  keyEnv: string;
  // What was typed for the package's inputs.
  inputs: Typed;
  // The name the person typed, once they did (named). Until then it is the package's.
  name: string;
  named: boolean;
  // Of the fields a package fills, those the person set: a change of the package
  // keeps them, and gives the others the new one's own.
  set: Partial<Record<"access" | "model" | "description", boolean>>;
  // What the agent is for, in a few words. Optional.
  description: string;
  // What the person did to its key's lines.
  lines: SetLines;
  // What a half-done save did to the key: its lines as they were, and as it left
  // them. While the key holds the latter, the form works on from the former.
  wrote?: { from: KeyPolicy; to: KeyPolicy };
  // The key's save went through, and the agent's did not.
  keySaved?: boolean;
  // The key could not be read after it changed. The next save starts by reading it.
  unread?: boolean;
}

// holdsModel is whether an agent can be made on a harness: some access
// reaches a model. One whose every access is kind none (the shell, which
// runs a command line) is no agent, and the form does not offer it.
const holdsModel = (h: Harness) => !(h.access?.length && h.access.every((x) => x.kind === "none"));
const usable = (h: Harness) =>
  holdsModel(h) && !h.disabled && (h.access ?? []).some((x) => !x.disabled);
// Antigravity runs on Linux alone. Its package says so, so an agent gets it from its
// package only: no edit switches one to it.
const packageOnly = (h: Harness) => h.name === "agy";
const accessesOf = (h?: Harness): AccessOption[] => h?.access ?? [];
const firstAccess = (h?: Harness) => accessesOf(h).find((x) => !x.disabled);

// The service's limit on a description, in UTF-8 bytes. A Cyrillic letter is
// two, most CJK characters three.
const DESCRIPTION_MAX = 16384;
// How few bytes left are worth saying.
const DESCRIPTION_CLOSE = 512;
// The bytes left for a description, as it is sent (trimmed). Below zero: over.
const descriptionLeft = (text: string) => DESCRIPTION_MAX - new TextEncoder().encode(text.trim()).length;
const leftWords = (left: number) => {
  const n = Math.abs(left);
  return `${n} ${n === 1 ? "byte" : "bytes"} ${left < 0 ? "too long" : "left"}`;
};

// name, or where a saved agent has it already, the first free "name 2", "name 3".
function freeName(name: string, agents: SavedAgent[]): string {
  const taken = new Set(agents.map((a) => a.name.trim().toLowerCase()));
  for (let n = 1; ; n++) {
    const free = n === 1 ? name : `${name} ${n}`;
    if (!taken.has(free.toLowerCase())) return free;
  }
}

// startModel is a new agent's model on acc: none on a subscription, so the
// harness uses its own default (a fixed name can be one the account
// refuses, as gpt-5.5 on a ChatGPT sign-in); the first offered on
// OpenRouter or a provider such as xAI, which need one.
function startModel(acc: AccessOption | undefined): string {
  if (!acc || acc.kind === "subscription" || acc.kind === "api") return "";
  return acc.models[0] ?? "";
}

const BLANK: FormState = {
  harness: "",
  access: "",
  model: "",
  // No variable: the OpenRouter key is set on Models only. Control
  // still reads the variable an agent saved before names.
  keyEnv: "",
  inputs: {},
  name: "",
  named: false,
  set: {},
  description: "",
  lines: NOTHING_SET,
};

function formOf(a: SavedAgent): FormState {
  return {
    ...BLANK,
    harness: a.harness,
    access: a.access,
    model: a.model ?? "",
    keyEnv: a.key_env ?? "",
    name: a.name,
    named: true,
    // All of a saved agent is as a person set it.
    set: { access: true, model: true, description: true },
    description: a.description ?? "",
  };
}

// A model of a subscription or a vendor's API key is that harness's own: another
// harness has another vendor there. OpenRouter's ids are the same on each.
const ownVendor = (access?: string) => access === "subscription" || access === "api";

// The fields a choice gives by itself: a package its own, with what was typed for its
// inputs; with no package, on an edit, the harness picked and its first access.
type Own = Pick<FormState, "harness" | "access" | "model" | "description">;
function ownOf(p: AgentPackage | null, inputs: Typed, hs: Harness[], harness: string): Own {
  if (p) {
    const of = (k: "harness" | "access" | "model" | "description") => given(p, k, inputs) ?? "";
    return { harness: of("harness"), access: of("access"), model: of("model"), description: of("description") };
  }
  const acc = firstAccess(hs.find((x) => x.name === harness));
  return { harness, access: acc?.kind ?? "", model: startModel(acc), description: "" };
}

// moved is the form after a change of the package, of its inputs, of the harness or of
// the access. What the person set stays, where the new choice can hold it. The rest is
// the new choice's own, so nothing of the last package is left behind. A field put back
// to what the last choice (was) gave is not one the person set.
function moved(cur: FormState, was: AgentPackage | null, p: AgentPackage | null, hs: Harness[], to: { harness?: string; access?: string; inputs?: Typed }): FormState {
  const inputs = to.inputs ?? cur.inputs;
  const own = ownOf(p, inputs, hs, to.harness ?? cur.harness);
  const old = ownOf(was, cur.inputs, hs, cur.harness);
  const accessesAt = (harness: string) => accessesOf(hs.find((x) => x.name === harness));
  const oldModel = cur.access === old.access ? old.model : startModel(accessesAt(cur.harness).find((x) => x.kind === cur.access));
  const set = {
    // A saved agent's access is its own, also where it is the harness's first.
    access: !!cur.set.access && (!was || cur.access !== old.access),
    model: !!cur.set.model && cur.model !== oldModel,
    description: !!cur.set.description && cur.description !== old.description,
  };
  const find = (kind?: string) => accessesAt(own.harness).find((x) => x.kind === kind && !x.disabled);
  const picked = find(to.access) ?? (set.access ? find(cur.access) : undefined);
  const access = picked?.kind ?? own.access;
  const acc = picked ?? find(access);
  const same = cur.harness === own.harness && cur.access === access;
  const keepModel =
    set.model &&
    (same || !!acc?.models.includes(cur.model) || (!!acc?.any_model && cur.access === access && cur.model !== "" && !ownVendor(access)));
  return {
    ...cur,
    inputs,
    harness: own.harness,
    access,
    model: keepModel ? cur.model : access === own.access ? own.model : startModel(acc),
    description: set.description ? cur.description : own.description,
    set: { ...cur.set, ...set, access: !!picked, model: keepModel },
  };
}

// What of typed a package still takes: not a value whose input is gone, or whose
// input's list no longer has it.
const stillTaken = (p: AgentPackage, typed: Typed): Typed =>
  Object.fromEntries(Object.entries(typed).filter(([k, v]) => {
    const input = p.inputs?.properties?.[k];
    return !!input && (input.enum?.includes(String(v)) ?? true);
  }));

// The package choice for a file of one's own. No package's name has a colon.
const FILE = "file:";

export const AgentsDialog: React.FC<AgentsDialogProps> = ({
  loadHarnesses,
  createAgent,
  updateAgent,
  onClose,
  edit,
  onChanged,
  agents,
  secrets,
  saveSecret,
  machines,
  stale,
  loadModels,
  loadPackages,
  readPackage,
  checkPackage,
  keys,
  kept,
}) => {
  const [harnesses, setHarnesses] = useState<Harness[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The form, once the harnesses are known.
  const [form, setForm] = useState<FormState | null>(null);
  const editing = edit?.id ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the form was filled from; null on an edit, and until a package is read.
  const [made, setMade] = useState<PackageSource | null>(kept?.current?.made ?? null);
  const pkg = made?.pkg ?? null;
  // A file of the person's own, and what was wrong with it.
  const [onFile, setOnFile] = useState(!!kept?.current?.onFile);
  const [file, setFile] = useState(kept?.current?.file ?? "");
  const [checking, setChecking] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // The fields stand for what is chosen now: a file once it was checked as it is.
  const filled = !!edit || (!!made && (onFile ? made.file === file : made.file === undefined));
  // A model key typed under Access and not saved, or on its way.
  const [keyTyped, setKeyTyped] = useState<"typed" | "saving" | null>(null);
  // Create was pressed with one typed.
  const [keyFirst, setKeyFirst] = useState(false);
  // The model key whose save was refused as changed elsewhere (412).
  const [keyStale, setKeyStale] = useState<string | null>(null);
  const accessRef = useRef<HTMLDivElement>(null);
  const key = useAgentKey(keys, edit?.key_id);
  // Someone changed the key's lines while the form was open.
  const [keyMoved, setKeyMoved] = useState(false);
  // What the service said of the key's new lines, for the reply to the save.
  const keyWarnings = useRef<string[]>([]);
  const descriptionId = useId();
  const fileId = useId();
  const roleInput = useRef<HTMLInputElement>(null);
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadHarnesses().then(
      (hs) => {
        if (!active) return;
        setHarnesses(hs);
        setForm(kept?.current?.form ?? (edit ? formOf(edit) : BLANK));
      },
      (err: Error) => active && setLoadError(err.message),
    );
    return () => {
      active = false;
    };
    // The form is made once, for the agent the dialog opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadHarnesses]);

  useEffect(() => {
    if (kept && form) kept.current = { form, made, onFile, file };
  }, [kept, form, made, onFile, file]);

  // The list of models for the form's harness and access, read when either
  // changes; a typed name is still taken, and none is the tool's default.
  // OpenRouter uses the same AgentBus route: control fetches OpenRouter.
  const [models, setModels] = useState<ModelList | null>(null);
  const [modelsBusy, setModelsBusy] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const modelsFor = form ? `${form.harness} ${form.access}` : "";
  // Ownership for every models request (effect load or Refresh). A later
  // harness/access change or a newer refresh takes the token so an outdated
  // reply cannot write the list, clear the current error, or drop Loading.
  const modelsSeq = useRef(0);
  const readModels = (refresh: boolean) => {
    if (!loadModels || !form?.harness || !form.access) return () => undefined;
    const [h, a] = [form.harness, form.access];
    const mine = ++modelsSeq.current;
    const stillMine = () => mine === modelsSeq.current;
    setModelsBusy(true);
    // What went wrong stays in place until the new answer.
    if (!refresh) setModelsError(null);
    loadModels(h, a, refresh)
      .then(
        (l) => {
          if (!stillMine()) return;
          setModels(l);
          setModelsError(null);
        },
        (err: Error) => {
          if (!stillMine()) return;
          // A refresh that fails keeps the list already shown. Keep the API's words.
          setModelsError(err.message);
        },
      )
      .finally(() => {
        if (stillMine()) setModelsBusy(false);
      });
    return () => {
      if (stillMine()) modelsSeq.current++;
    };
  };
  useEffect(() => {
    setModels(null);
    setModelsError(null);
    return readModels(false);
    // The list follows the harness and access only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelsFor, loadModels]);

  const hs = harnesses ?? [];
  const harness = form ? hs.find((h) => h.name === form.harness) : undefined;
  // Its name on screen: the service's label, else the product name.
  const hName = form ? harnessName(form.harness, harness?.label) : "";
  const access = form
    ? accessesOf(harness).find((x) => x.kind === form.access)
    : undefined;

  const update = (patch: Partial<FormState>) => setForm((cur) => cur && { ...cur, ...patch });
  // A field the person set, which a change of the package keeps.
  const setOwn = (patch: Partial<Pick<FormState, "model" | "description">>) =>
    setForm((cur) => cur && { ...cur, ...patch, set: { ...cur.set, ...Object.fromEntries(Object.keys(patch).map((k) => [k, true])) } });
  const move = (to: { harness?: string; access?: string; inputs?: Typed }) => setForm((cur) => cur && moved(cur, pkg, pkg, hs, to));

  // The name and what was set of its key are not a package's to give, so a pick
  // leaves them. Another package's inputs are its own; a file checked again keeps
  // what was typed for those it still has.
  const fillFrom = (now: PackageSource) => {
    setMade(now);
    setOnFile(now.file !== undefined);
    setRoleError(null);
    setForm((cur) => cur && moved(cur, pkg, now.pkg, hs, { inputs: now.file !== undefined && made?.file !== undefined ? stillTaken(now.pkg, cur.inputs) : {} }));
  };
  const packages = usePackages(editing || !harnesses ? undefined : loadPackages, readPackage, (p) => fillFrom({ pkg: p }), !kept?.current?.made && !kept?.current?.onFile);
  const readingPkg = packages.reading !== null;
  const pickPackage = (v: string) => {
    if (busy || roleBusy) return;
    setError(null);
    if (v !== FILE) return packages.pick(v);
    packages.pick(null);
    setOnFile(true);
  };
  const typeFile = (text: string) => {
    setFile(text);
    setFileError(null);
    setError(null);
  };
  const checkFile = async () => {
    if (!checkPackage || !file.trim()) return;
    setChecking(true);
    setFileError(null);
    try {
      const now = await checkPackage(file);
      if ("error" in now) setFileError(now.error);
      else fillFrom({ pkg: now.pkg, file });
    } catch (err) {
      setFileError((err as Error).message);
    } finally {
      setChecking(false);
    }
  };

  // The name: what the person typed, else the package's own, or a free one near it:
  // the service takes no name twice. It holds still while a save is in flight: the new
  // agent may be listed before it is answered.
  const suggested = freeName((pkg && given(pkg, "name", form?.inputs)) ?? "", agents ?? []);
  const lastSuggested = useRef(suggested);
  useEffect(() => {
    if (!busy) lastSuggested.current = suggested;
  }, [busy, suggested]);
  const name = !form ? "" : form.named ? form.name : busy ? lastSuggested.current : suggested;

  // Its key's lines: what it holds, or for a new agent what it gets when none
  // are sent, then what the person did.
  // A saved agent may have no mode: it works in its workspace's.
  const mode = edit ? agentMode(edit) : ((pkg && given(pkg, "mode", form?.inputs)) ?? DEFAULT_AGENT_MODE);
  // Where the form's lines start, for a key that holds these: as they were before
  // its own half-done save, unless someone changed them since.
  const startOf = (held: KeyPolicy): KeyPolicy => (form?.wrote && samePolicy(held, form.wrote.to) ? form.wrote.from : held);
  const base = editing ? startOf(key.k?.policy ?? {}) : (pkg?.needs?.policy ?? {});
  const set = form?.lines ?? NOTHING_SET;
  // Whether its turns may run with no box, which a line on permissions has to skip.
  const noBox = !!edit?.box && mode !== "copy";
  const lines = linesNow(set, base, noBox);
  // The lines it is to hold, when they are not what it would hold anyway.
  const wanted: KeyPolicy | null = "policy" in lines && !samePolicy(lines.policy, base) ? lines.policy : null;
  // What the person did changes the key's lines, so it takes a key that was read.
  const needsKey = !!edit?.key_id && !!keys && anySet(set);
  const keyWaits = needsKey && !key.read && !key.error;

  // The body of an edit. The service keeps what a PUT leaves out: the mode, the box
  // and the home.
  const fields = (f: FormState): AgentFields => {
    const out: AgentFields = {
      name: name.trim(),
      harness: f.harness,
      access: f.access,
      // An empty description is sent, so it clears a stored one.
      description: f.description.trim(),
    };
    if (f.model.trim()) out.model = f.model.trim();
    // An agent saved before keys were set on Models keeps the variable
    // it names; the form has no field for one.
    if (f.access === "openrouter" && f.keyEnv.trim())
      out.key_env = f.keyEnv.trim();
    return out;
  };

  const importRole = async (file: File) => {
    // Package reads fill the whole form. Finish them before starting a role
    // import, and keep package selection unavailable until that import settles.
    if (busy || readingPkg || roleBusy) return;
    setRoleBusy(true);
    setRoleError(null);
    try {
      const role = await readRoleFile(file);
      // Import just the two fields; keep the person's model and setup.
      setForm((cur) => cur && { ...cur, ...role, named: true, set: { ...cur.set, description: true } });
    } catch (err) {
      setRoleError((err as Error).message);
    } finally {
      setRoleBusy(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!filled) {
      if (onFile && !checking && !readingPkg) void checkFile();
      return;
    }
    if (!form || busy || readingPkg || roleBusy || keyWaits || keyTyped === "saving") return;
    // A package's own name may wait for an input: the service says which.
    if (!name.trim() && (editing || form.named)) {
      setError("Give the agent a name.");
      return;
    }
    // A key typed and not saved would be dropped without a word.
    setKeyFirst(keyTyped === "typed");
    if (keyTyped) {
      setError(null);
      return;
    }
    const left = descriptionLeft(form.description);
    if (left < 0) {
      setError(`The description is ${leftWords(left)}.`);
      return;
    }
    if ("why" in lines) {
      setError(lines.why);
      return;
    }
    if (needsKey && !key.k?.policy && !form.unread) {
      setError(key.k ? policyWords(undefined).join(" ") : (key.error ?? notListed(edit!.key_id!)));
      return;
    }
    setBusy(true);
    setError(null);
    setKeyMoved(false);
    let saved: SavedAgent | null = null;
    // Reads the key as it is now. The form shows it, or that it could not be read,
    // for the person to save again.
    const readKey = async () => {
      let why: string | undefined;
      const k = await key.again().catch((e: Error) => {
        why = e.message;
        return undefined;
      });
      setForm((cur) => cur && { ...cur, unread: !k?.policy });
      if (k?.policy) setKeyMoved(true);
      else setError((cur) => cur ?? why ?? (k ? policyWords(undefined).join(" ") : notListed(edit!.key_id!)));
    };
    // Writes k as the form has its lines, worked out from where they start, if it
    // does not hold them. What it did, or null.
    const writeKey = async (k: ApiKey, from: KeyPolicy): Promise<FormState["wrote"] | null> => {
      const next = linesNow(set, from, noBox);
      if (!("policy" in next) || samePolicy(next.policy, k.policy!)) return null;
      const put = await keys!.update(k.id, k.version ?? 1, next.policy);
      keyWarnings.current = put.warnings ?? [];
      key.setKey(put);
      return { from, to: put.policy ?? next.policy };
    };
    try {
      const k = key.k;
      if (form.unread) {
        await readKey();
        return;
      }
      if (!editing) {
        const body = createBody(made!, form.inputs, { ...form, name });
        // A sent policy takes the place of the package's lines, whole.
        saved = await createAgent(wanted ? { ...body, policy: wanted } : body);
      } else {
        // The key first: a change it refuses leaves the agent as it was.
        const wrote = k?.policy && (await writeKey(k, startOf(k.policy)));
        if (wrote) setForm((cur) => cur && { ...cur, keySaved: true, wrote });
        saved = await updateAgent(editing, fields(form));
      }
    } catch (err) {
      if (isStale(err)) {
        setError(err.stale.words);
        setForm((cur) => cur && { ...cur, keySaved: false });
        await readKey();
      } else setError((err as Error).message);
    } finally {
      setBusy(false);
    }
    if (saved && keyWarnings.current.length) saved = { ...saved, warnings: [...keyWarnings.current, ...(saved.warnings ?? [])] };
    if (saved) {
      onChanged?.(saved);
      onClose();
    }
  };

  // What the Model field offers: the harness's own, then the list read now.
  const listed = models && models.harness === form?.harness && models.access === form?.access ? models : null;
  const offered = [...(access?.models ?? [])];
  const modelLabels: Record<string, string> = {};
  for (const m of listed?.models ?? []) {
    if (!offered.includes(m.id)) offered.push(m.id);
    if (m.label) modelLabels[m.id] = m.label;
  }
  const openRouter = form?.access === "openrouter";
  // A key set in Models that the access uses: the vendor's (access "api")
  // or a provider's, such as xAI's (access "xai"). The service names it.
  const apiKey = form?.access === "api" || (!openRouter && !!access?.key_name);
  // Suggested ids from the harness, then the rest of the AgentBus catalogue.
  const orChoices: ComboChoice[] | undefined =
    openRouter && loadModels
      ? orderModels(listed?.models ?? [], access?.models ?? []).map((row) => ({
          value: row.id,
          label: row.title,
          detail: row.detail || undefined,
          group: row.group,
          search: row.search,
        }))
      : undefined;

  // The list has no model: what the menu says. An OpenRouter list is never empty,
  // so there it is a fault. An empty model is the harness's default, unless this
  // access needs one.
  const none = !!listed && listed.models.length === 0 && listed.source !== "fixed";
  const needsModel = !!access && !ownVendor(access.kind);
  const listFault = modelsError ?? (none ? (openRouter ? listed.error || OPENROUTER_EMPTY : undefined) : listed?.error);
  const noList = modelsBusy ? <Loading /> : none && !openRouter ? <span className="menu-none">No list of {hName}'s models yet.{needsModel && " Type a model id."}</span> : undefined;

  // On edit the harness is a choice; where the agent came from is not.
  const madeFrom = edit ? madeFromOf(edit) : null;
  // An agent that is on a package's own harness already keeps it in sight.
  const offeredHarnesses = hs.filter((h) => holdsModel(h) && (!h.disabled || h.name === form?.harness) && (!packageOnly(h) || h.name === edit?.harness));
  const notHere = `Not installed where ${PRODUCT} runs`;
  // No machine has all the package needs. It is no reason not to make the agent.
  const runnerWhy = made && filled && made.file === undefined ? packages.list?.find((p) => p.package === made.pkg.package)?.runnerWhy : undefined;
  const notFound = harness && !harness.found && <Status state="needs" reason={notHere} />;
  // Access, and what is wrong with it. One access is no choice, so only a fault shows.
  const offers = accessesOf(harness).filter((x) => !x.disabled || x.kind === form?.access);
  // Advice about the tool's own login, only for an agent whose turns use it.
  const signIn = form && usesOwnLogin(access) && loginToBe(form, edit) === "machine" ? signInFault(form.harness, hName, machines) : null;
  const keyVendor = openRouter ? "openrouter" : apiKey ? access?.key_name : undefined;
  const stored = secrets?.find((x) => keyVendor && x.name === modelSecret(keyVendor));
  const noKey = !!secrets && !!keyVendor && !(stored?.set && !stored.unusable);
  const keyChanged = !!keyVendor && keyStale === keyVendor;
  // A text typed over lines that changed since: what it is sent in place of.
  const typedOver = lines.moved && (
    <Notice kind="warn" className="key-stale">
      The lines you typed are sent in place of these{keyMoved && key.k ? `, version ${key.k.version}` : ""}: {policyWords(lines.under).join(" ")}{" "}
      <Button kind="link" className="key-under" onClick={() => {
        setKeyMoved(false);
        setForm((cur) => cur && { ...cur, lines: NOTHING_SET });
      }}>
        Use these
      </Button>
    </Notice>
  );

  // While a save is in flight nothing closes: its answer would land on
  // whatever came next.
  return (
    <Dialog
      title={editing ? `Edit ${edit?.name}` : "New agent"}
      label={editing ? "Edit agent" : "New agent"}
      className="agents-dialog agent-form agent-new"
      onClose={onClose}
      busy={busy || roleBusy}
      onSubmit={save}
    >
        {loadError && <Notice kind="error">{loadError}</Notice>}
        {!form && !loadError && <Loading />}
        {!form && loadError && <DialogActions />}
        {form && (
          <>
            {/* While a save is in flight nothing in the form changes: the
                answer closes the form with what was sent. */}
            <DialogBody>
              <fieldset className="ad-set" disabled={busy || roleBusy}>
                {editing ? (
                  <div className="nd-field ad-from-field">
                    <FieldLabel name={madeFrom ? "Package" : "Harness"} />
                    {madeFrom ? (
                      <MadeFrom agent={edit!} />
                    ) : (
                      <Select
                        name="harness"
                        label="Harness"
                        title={AGENT_HELP.harness}
                        value={form.harness}
                        onChange={(v) => move({ harness: v })}
                        disabled={busy}
                        options={offeredHarnesses.map((h) => ({
                          value: h.name,
                          label: harnessName(h.name, h.label),
                          hint: h.found ? undefined : "not installed",
                          disabled: !usable(h),
                        }))}
                      />
                    )}
                    {notFound}
                    {madeFrom && (
                      <div className="under">
                        <FieldLabel name="Harness" />
                        <Seg
                          label="Harness"
                          title={AGENT_HELP.harness}
                          dataKey="harness"
                          value={form.harness}
                          options={offeredHarnesses.map((h) => ({
                            value: h.name,
                            label: harnessName(h.name, h.label),
                            disabled: !usable(h),
                            title: !h.found ? notHere : undefined,
                          }))}
                          onChange={(v) => move({ harness: v })}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="nd-field ad-from-field">
                    <FieldLabel name="Package" />
                    <Select
                      name="package"
                      label="Package"
                      value={packages.reading ?? (onFile ? FILE : (pkg?.package ?? ""))}
                      placeholder="Pick one"
                      disabled={busy || roleBusy || checking}
                      onChange={pickPackage}
                      options={[
                        ...(checkPackage ? [{ value: FILE, label: "A file" }] : []),
                        ...(packages.list ?? []).map((p) => ({
                          value: p.package,
                          label: p.title || p.package,
                          hint: `v${p.version}`,
                          detail: p.summary || undefined,
                          group: "Packages",
                        })),
                      ]}
                    />
                    {(readingPkg || (!!loadPackages && !packages.list && !packages.error)) && <Loading />}
                    {packages.error && <Notice kind="error">{packages.error}</Notice>}
                    {runnerWhy ? <Notice kind="warn" className="runner-why">{runnerWhy}</Notice> : filled && notFound}
                  </div>
                )}
                {onFile && (
                  <div className="nd-field">
                    <div className="ad-role-row">
                      <label htmlFor={fileId}>
                        <FieldLabel name="File" />
                      </label>
                      <Button kind="secondary" small className="ad-pick-file" disabled={busy || roleBusy || checking} onClick={() => fileInput.current?.click()}>
                        From file…
                      </Button>
                    </div>
                    <input
                      ref={fileInput}
                      type="file"
                      accept=".yaml,.yml,.json"
                      hidden
                      onChange={(e) => {
                        const picked = e.target.files?.[0];
                        e.target.value = "";
                        if (picked) void readText(picked).then(typeFile, (err: Error) => setFileError(err.message));
                      }}
                    />
                    <textarea
                      id={fileId}
                      name="file"
                      rows={12}
                      placeholder="Paste the agent's file, as YAML or JSON"
                      value={file}
                      onChange={(e) => typeFile(e.target.value)}
                      spellCheck={false}
                      disabled={checking}
                    />
                    {fileError && (
                      <Notice kind="error" role="alert">
                        {fileError}
                      </Notice>
                    )}
                  </div>
                )}
                {filled && <>
                {pkg && <InputFields inputs={pkg.inputs} given={{}} typed={form.inputs} onType={(inputs) => move({ inputs })} />}
                <label>
                  <FieldLabel name="Name" help={editing ? undefined : AGENT_HELP.nameFrom} />
                  <input
                    name="name"
                    type="text"
                    value={name}
                    onChange={(e) => update({ name: e.target.value, named: true })}
                    // The package's name is there to type over.
                    onFocus={(e) => !form.named && e.currentTarget.select()}
                    aria-description={editing ? AGENT_HELP.name : `${AGENT_HELP.name} ${AGENT_HELP.nameFrom}`}
                    placeholder="A short name"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                {(offers.length > 1 || signIn || noKey || keyChanged) && (
                  <div className="nd-field ad-access" ref={accessRef}>
                    {offers.length > 1 && (
                      <>
                        <FieldLabel name="Access" />
                        <Seg
                          label="Access"
                          help={AGENT_HELP.access}
                          dataKey="access"
                          value={form.access}
                          options={offers.map((x) => ({
                            value: x.kind,
                            // One label per access kind, the same for every harness.
                            label: accessLabel(x.kind, x.label),
                            disabled: !!x.disabled,
                            title: `It ${accessHelp(x.kind)}.`,
                          }))}
                          onChange={(v) => move({ access: v })}
                        />
                      </>
                    )}
                    {signIn && (signIn.fault ? <Notice kind="warn" className="sign-in-fault">{signIn.text}</Notice> : <span className="nd-note sign-in-fault">{signIn.text}</span>)}
                    {noKey && (
                      <MissingKey
                        // Another vendor's key is another field: nothing typed goes over.
                        key={keyVendor}
                        vendor={keyVendor}
                        status={stored}
                        save={
                          saveSecret && {
                            ...saveSecret,
                            onSaved: (now) => {
                              setKeyStale(null);
                              saveSecret.onSaved(now);
                              // The field goes, so the focus goes back to the choice above it, or
                              // to Model where there is no choice.
                              const at = accessRef.current;
                              (at?.querySelector<HTMLElement>('[data-access][aria-checked="true"]') ?? at?.closest('form')?.querySelector<HTMLElement>('[name="model"]'))?.focus();
                            },
                            onStale: () => {
                              setKeyStale(keyVendor);
                              saveSecret.onStale();
                            },
                          }
                        }
                        onPending={(now) => {
                          setKeyTyped(now);
                          if (!now) setKeyFirst(false);
                        }}
                      />
                    )}
                    {keyChanged && (
                      <Notice kind="error" className="secrets-stale">
                        {CHANGED_ELSEWHERE}
                      </Notice>
                    )}
                  </div>
                )}
                <div className="nd-field">
                  <label>
                    <FieldLabel name="Model" optional={!needsModel} help={access?.any_model ? "Pick one, or type a model id." : undefined} />
                    {access?.any_model ? (
                      <Combo
                        name="model"
                        label="Model"
                        help={AGENT_HELP.model}
                        value={form.model}
                        onChange={(v) => setOwn({ model: v })}
                        placeholder={openRouter ? "an OpenRouter model id" : needsModel ? "a model id" : `${hName}'s default`}
                        suggestions={offered}
                        labels={modelLabels}
                        choices={orChoices}
                        empty={noList}
                      />
                    ) : (
                      <Select
                        name="model"
                        label="Model"
                        title={AGENT_HELP.modelOf}
                        value={form.model}
                        onChange={(v) => setOwn({ model: v })}
                        options={[
                          ...(access?.models ?? []).map((m) => ({ value: m, label: m })),
                          ...(form.model && !(access?.models ?? []).includes(form.model)
                            ? [{ value: form.model, label: form.model }]
                            : []),
                          { value: "", label: "Harness default" },
                        ]}
                      />
                    )}
                  </label>
                  {access?.any_model && listFault && (
                    <Notice kind="warn" className="ad-models">
                      {listFault}{" "}
                      <Button kind="link" className="ad-models-refresh" onClick={() => readModels(true)} disabled={modelsBusy}>
                        Refresh
                      </Button>
                    </Notice>
                  )}
                </div>
                <div className="nd-field ad-role">
                  <div className="ad-role-row">
                    <label htmlFor={descriptionId}>
                      <FieldLabel name="Description" optional />
                    </label>
                    {!editing && (
                      <Button kind="secondary" small title="A Markdown file with a name and a description" disabled={busy || readingPkg || roleBusy} onClick={() => roleInput.current?.click()}>
                        From file…
                      </Button>
                    )}
                  </div>
                  {!editing && (
                    <input
                      ref={roleInput}
                      type="file"
                      accept=".md,.markdown,text/markdown"
                      disabled={busy || readingPkg || roleBusy}
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void importRole(file);
                      }}
                    />
                  )}
                  {/* Several lines: a package's role is a first line, a blank
                      line, then more. The service's limit is in bytes, which
                      maxLength cannot count, so the box says what is left. */}
                  <textarea
                    id={descriptionId}
                    name="description"
                    rows={2}
                    value={form.description}
                    onChange={(e) => setOwn({ description: e.target.value })}
                    placeholder="What it is for, in a few words"
                    autoComplete="off"
                  />
                  {descriptionLeft(form.description) <= DESCRIPTION_CLOSE && (
                    <span className="nd-note" role="status">{leftWords(descriptionLeft(form.description))}</span>
                  )}
                  {roleBusy && <span className="nd-note">Reading…</span>}
                  {roleError && <Notice kind="error" role="alert">{roleError}</Notice>}
                </div>
                {mode === "direct" && (
                  <div className="nd-field ad-setup" role="group" aria-label="Setup">
                    <FieldLabel name="Setup" />
                    <span className="nd-note ad-mode">{IN_FOLDER}</span>
                  </div>
                )}
                {keys && (!editing || edit?.key_id) && (
                  <AgentKey
                    at={key}
                    keyId={edit?.key_id}
                    lines={lines}
                    onMay={(action, may) => setForm((cur) => cur && { ...cur, lines: { ...cur.lines, may: { ...cur.lines.may, [action]: may } } })}
                    said={error}
                    onText={(text) => setForm((cur) => cur && { ...cur, lines: { typed: { text, over: cur.lines.typed?.over ?? base }, may: {} } })}
                  />
                )}
                {!keyMoved && typedOver}
                </>}
              </fieldset>
            </DialogBody>
            <div className="nd-foot">
              {/* Not when what changed is this form's own save. */}
              {stale && !busy && (
                <Notice kind="warn" className="ad-stale" role="status">
                  Changed elsewhere since you opened it. Saving writes what this form holds.
                </Notice>
              )}
              {error && (
                <Notice kind="error">
                  <WithCode text={error} />
                </Notice>
              )}
              {keyFirst && keyTyped === "typed" && keyVendor && <Notice kind="error" className="key-first">Save the {modelKeyLabel(keyVendor)} first, or clear the field.</Notice>}
              {!busy && form.keySaved && key.k && (
                <Notice kind="warn" className="key-saved">
                  Its key is saved, version {key.k.version}: {policyWords(key.k.policy).join(" ")} The agent is not.
                </Notice>
              )}
              {keyMoved && key.k && (typedOver || (
                <Notice kind="warn" className="key-stale">
                  Its lines now, version {key.k.version}: {policyWords(key.k.policy).join(" ")}{" "}
                  {form.lines.typed ? "The lines you typed take their place." : anySet(form.lines) && "The switches you set go on top."}
                </Notice>
              ))}
              <DialogActions>
                <Button kind="primary" type="submit" className="ad-save" disabled={busy || checking || readingPkg || roleBusy || keyWaits || keyTyped === "saving" || (editing ? !form.harness || !form.access : !filled && !(onFile && file.trim()))}>
                  {checking ? "Checking…" : busy ? "Saving…" : editing ? "Save" : onFile && !filled ? "Check" : "Create agent"}
                </Button>
              </DialogActions>
            </div>
          </>
        )}
    </Dialog>
  );
};

// Whether the reply to a save says more than that it was saved: lines on the
// agent's key, or a warning.
export const saysMore = (a: SavedAgent) => !!(a.warnings?.length || a.policy?.allow || a.policy?.forbid?.length);

// AgentSaved is what that reply says, after the form has closed.
export const AgentSaved: React.FC<{ agent: SavedAgent; onClose: () => void }> = ({ agent, onClose }) => (
  <Dialog title={`${agent.name} saved`} onClose={onClose} className="agent-form agent-saved">
    <div className="nd-field">
      <FieldLabel name="Its key" />
      <span className="nd-note key-policy">
        {agent.policy && policyWords(agent.policy).join(" ")} {agent.key_id && <KeyLinks text={agent.key_id} />}
      </span>
    </div>
    {agent.warnings?.map((w) => (
      <Notice key={w} kind="warn">
        {w}
      </Notice>
    ))}
    <DialogActions cancel={false}>
      <Button kind="primary" className="saved-done" onClick={onClose}>
        Done
      </Button>
    </DialogActions>
  </Dialog>
);

// What is wrong with the tool's own login, for an agent whose turns use it, as the
// machines report it, with how to put it right. Nothing while it is logged in on one, or a machine has not said yet. fault:
// false where nothing can check it, which is not the same as not logged in.
function signInFault(harness: string, name: string, machines?: RunnerInfo[]): { text: string; fault: boolean } | null {
  const own = ownSignIn(harness, machines);
  if (!own || own.yes.length > 0) return null;
  const on = (l: string[]) => l.join(", ");
  if (own.no.length > 0) return { fault: true, text: `Log in to ${name} on ${on(own.no)}.` };
  // Logged in, with an account the vendor says cannot use the tool.
  if (own.ineligible.length > 0) return { fault: true, text: `On ${on(own.ineligible)}, ${ineligibleWords(harness)}.` };
  if (own.checking.length > 0) return null;
  // No status command the runner reads.
  if (own.unknown.length > 0) return { fault: false, text: `Can't check ${name}'s login on ${on(own.unknown)}.` };
  if (own.offline.length > 0) return { fault: true, text: `Bring ${on(own.offline)} online, or log in to ${name} on another machine.` };
  return { fault: false, text: `Can't check ${name}'s login.` };
}

// MissingKey is the model key an agent on a key needs, when none is stored or the
// one stored cannot be used: the field that sets it on the Models page.
const MissingKey: React.FC<{
  vendor: string;
  status?: SecretStatus;
  save?: AgentsDialogProps["saveSecret"];
  onPending: React.ComponentProps<typeof SecretField>["onPending"];
}> = ({ vendor, status, save, onPending }) => {
  const label = modelKeyLabel(vendor);
  const help = `${status?.set ? "" : "None is stored yet. "}${KEPT} It is listed in Keys, where you can change it.`;
  const fault = status?.set ? "It cannot be used. Set it again." : !save && "Not set.";
  return (
    <div className="under ad-key" data-secret={modelSecret(vendor)}>
      <FieldLabel name={label} help={help} />
      {fault && <Notice kind="warn">{fault}</Notice>}
      {save && <SecretField name={modelSecret(vendor)} label={label} help={help} placeholder={MODEL_KEYS[vendor]?.placeholder} status={status} {...save} onPending={onPending} />}
    </div>
  );
};
