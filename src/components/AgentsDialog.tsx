import { anySet, ApiKey, ApiKeysApi, BoxSet, isStale, KeyPolicy, linesByDefault, linesNow, NOTHING_SET, policyWords, pressBox, pressMay, samePolicy, SetLines, withCopyLines } from '../data/apiKeys';
import { AgentKey, notListed, useAgentKey } from './ApiKeys';
import React, { useEffect, useId, useRef, useState } from "react";
import { Button, buttonClass, Combo, ComboChoice, FieldLabel, Option, Seg, Select, Switch } from "./Controls";
import { Dialog, DialogActions, DialogBody } from "./Dialog";
import { KeyLinks, Loading, Notice, WithCode } from "./Notice";
import { accessLabel, harnessName, LOADING, MODE_NOTE, PRODUCT } from "../words";
import { agentMode, DEFAULT_AGENT_MODE, MODE_WORD } from "../data/agentMode";
import { agentHome, DEFAULT_AGENT_HOME, HOME_WORD } from "../data/agentHome";
import { AccessOption, AgentFields, AgentHome, Harness, ModelList, modeOf, RunnerInfo, SavedAgent, SecretStatus, WorkspaceMode } from "../types";
import { Status, type StatusState } from "./Icons";
import { Row, Rows } from "./Row";
import { MODEL_KEYS, modelSecret } from "../data/modelKeys";
import { follow, PAGE_PATHS } from "../page";
import { ineligibleWords, ownSignIn, usesOwnLogin } from "./SignInDot";
import { OPENROUTER_EMPTY, orderModels } from "../data/openRouterModels";
import { AgentCreate, AgentPackage, fromPackageBody, given, harnessesOf, madeFromOf, PackageSummary, startsOf } from "../data/packages";
import { MadeFrom, usePackages } from "./PackagePicker";
import { readRoleFile } from "../data/roleFile";

// The New agent form, and the same form to edit a saved agent. On show is what
// makes an agent: Name (it follows From and Model until the person types one),
// From (a harness, or a package; on edit Harness), Model, and its key's row.
// Behind More: the harness of a package that names one,
// Description, Access (only what that harness offers), Setup (data/agentHome.ts;
// set on create, read-only on edit), Mode (data/agentMode.ts) and whether it runs
// with no box. Only what works is offered: a harness or an access the service
// marks not available is left out. The agents themselves are listed in the left
// column (AgentsColumn), which edits and removes them.

interface AgentsDialogProps {
  loadHarnesses: () => Promise<Harness[]>;
  createAgent: (f: AgentCreate) => Promise<SavedAgent>;
  updateAgent: (id: string, f: AgentFields) => Promise<SavedAgent>;
  onClose: () => void;
  // The agent to edit; absent, the form makes a new one.
  edit?: SavedAgent;
  // Called after a save, with the agent as the service answered it.
  onChanged?: (a: SavedAgent) => void;
  // What was typed, held for the form while another page is open (Models, from
  // its own link): a form opened with one goes on from it.
  kept?: React.RefObject<AgentDraft | null>;
  // The secrets control keeps (GET /api/v0/secrets): whether the key of an
  // agent on OpenRouter or a vendor's API key is set. onOpenModels opens
  // the Models page, where it is set. Absent: no key card.
  secrets?: SecretStatus[] | null;
  onOpenModels?: () => void;
  // The machines and what each reports of its CLIs' own sign-ins: an agent
  // on a plan uses its tool's own sign-in on the machine that runs the turn.
  machines?: RunnerInfo[];
  // The agent on edit was changed elsewhere since the form opened.
  stale?: boolean;
  // The models a harness's access can use now (GET /api/v0/harnesses/<h>/
  // models), offered beside the harness's own. For OpenRouter this is the
  // AgentBus catalogue (control fetches OpenRouter server-side). Absent: only
  // the harness's own model ids; typing an id still works.
  loadModels?: (harness: string, access: string, refresh?: boolean) => Promise<ModelList>;
  // The agent packages a new agent can start from, and one read whole
  // (PackagePicker). Absent: From offers the harnesses alone.
  loadPackages?: () => Promise<PackageSummary[]>;
  readPackage?: (name: string) => Promise<AgentPackage>;
  // AgentBus's own keys: the agent's key's lines and what it inherits.
  // Absent: a service whose keys hold no lines.
  keys?: ApiKeysApi;
}

export interface AgentDraft {
  form: FormState;
  pkg: AgentPackage | null;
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

interface FormState {
  harness: string;
  access: string;
  model: string;
  keyEnv: string;
  name: string;
  // The person typed a name: it no longer follows harness and model.
  named: boolean;
  // What the agent is for, in a few words. Optional.
  description: string;
  // Where its edits land. Direct for a new agent.
  mode: WorkspaceMode;
  // It asks to run with no box. Never for a new agent.
  noBox: boolean;
  // Whose setup it uses: set when it is made, fixed after.
  home: AgentHome;
  // What the person did to its key's lines.
  lines: SetLines;
  // The box as it was when the key's lines were last right for it: the agent's,
  // or a save's whose agent then failed.
  boxWas: Pick<FormState, "noBox" | "mode">;
  // Of the two saves, the one that went through while the other did not.
  half?: "key" | "agent";
  // The agent as a save left it whose key then failed.
  agentSaved?: SavedAgent;
  // The key could not be read after it changed. was: what it is to hold, when
  // the form knows. The next save starts by reading it.
  unread?: { was?: KeyPolicy };
}

// Whether its turns run with no box: a copy keeps the box.
const boxless = (f: Pick<FormState, "noBox" | "mode">) => f.noBox && f.mode === "direct";
// The box as the key's lines follow it. On is a change once its turns have none;
// off only when the person switched it off, never by a change of the mode.
const boxSet = (f: FormState): BoxSet => ({
  none: boxless(f),
  set: boxless(f) && !boxless(f.boxWas) ? true : f.boxWas.noBox && !f.noBox ? false : undefined,
});

// holdsModel is whether an agent can be made on a harness: some access
// reaches a model. One whose every access is kind none (the shell, which
// runs a command line) is no agent, and the form does not offer it.
const holdsModel = (h: Harness) => !(h.access?.length && h.access.every((x) => x.kind === "none"));
const usable = (h: Harness) =>
  holdsModel(h) && !h.disabled && (h.access ?? []).some((x) => !x.disabled);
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

function autoName(f: FormState, harnesses: Harness[]): string {
  const label = harnessName(f.harness, harnesses.find((h) => h.name === f.harness)?.label);
  return f.model ? `${label} · ${f.model}` : label;
}

// startModel is a new agent's model on acc: none on a subscription, so the
// harness uses its own default (a fixed name can be one the account
// refuses, as gpt-5.5 on a ChatGPT sign-in); the first offered on
// OpenRouter or a provider such as xAI, which need one.
function startModel(acc: AccessOption | undefined): string {
  if (!acc || acc.kind === "subscription" || acc.kind === "api") return "";
  return acc.models[0] ?? "";
}

function freshForm(harnesses: Harness[]): FormState {
  const h = harnesses.find(usable);
  const acc = firstAccess(h);
  const f: FormState = {
    harness: h?.name ?? "",
    access: acc?.kind ?? "",
    model: startModel(acc),
    // No variable: the OpenRouter key is set on Models only. Control
    // still reads the variable an agent saved before names.
    keyEnv: "",
    name: "",
    named: false,
    description: "",
    mode: DEFAULT_AGENT_MODE,
    noBox: false,
    home: DEFAULT_AGENT_HOME,
    lines: NOTHING_SET,
    boxWas: { noBox: false, mode: DEFAULT_AGENT_MODE },
  };
  f.name = autoName(f, harnesses);
  return f;
}

function formOf(a: SavedAgent): FormState {
  const mode = agentMode(a) ?? "copy";
  const noBox = a.box === "none";
  return {
    harness: a.harness,
    access: a.access,
    model: a.model ?? "",
    keyEnv: a.key_env ?? "",
    name: a.name,
    named: true,
    description: a.description ?? "",
    mode,
    noBox,
    home: agentHome(a),
    lines: NOTHING_SET,
    boxWas: { noBox, mode },
  };
}

// accessFor is the access a new agent starts on: the package's, where the
// harness has it, else the harness's first.
function accessFor(p: AgentPackage | null, h?: Harness): AccessOption | undefined {
  const has = p ? startsOf(p, "access").map((k) => accessesOf(h).find((x) => x.kind === k && !x.disabled)).find(Boolean) : undefined;
  return has ?? firstAccess(h);
}

// formFrom puts a package's fields over a blank form: each field the package
// gives (its own value, or its input's default or first choice), where the
// harness and access work here. What it leaves open keeps the blank form's value.
function formFrom(p: AgentPackage | null, hs: Harness[]): FormState {
  const f = freshForm(hs);
  if (!p) return f;
  const h = startsOf(p, "harness").map((n) => hs.find((x) => x.name === n && usable(x))).find(Boolean) ?? hs.find((x) => x.name === f.harness);
  const acc = accessFor(p, h);
  Object.assign(f, { harness: h?.name ?? "", access: acc?.kind ?? "", model: given(p, "model") ?? startModel(acc), description: given(p, "description") ?? "" });
  const mode = given(p, "mode");
  if (mode) f.mode = modeOf({ mode });
  const name = given(p, "name");
  f.named = !!name;
  f.name = name || autoName(f, hs);
  return f;
}

// The vendor whose list-models call a key's list comes from, by the key's
// vendor.
const vendorOf: Record<string, string> = { anthropic: "Anthropic's", openai: "OpenAI's", gemini: "the Gemini API's" };

// sourceText says where a list of models came from; keyName is the API key
// of access "api" (anthropic, openai, gemini), absent for OpenRouter.
function sourceText(source: string, label: string, keyName?: string): string {
  switch (source) {
    case "api":
      return keyName ? `${vendorOf[keyName] ?? "the vendor's"} list, read with your API key` : "OpenRouter's list";
    case "command":
      return `${label} itself, where its sign-in is`;
    case "runner":
      return `${label}'s own list, after its last turn`;
    case "fixed":
      return keyName ? `the models ${PRODUCT} suggests; any other id works too` : `${label}'s aliases, always the newest of each`;
  }
  return "the service";
}

// when is a time as the person's clock reads it, to the minute.
const when = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const today = d.toDateString() === new Date().toDateString();
  return today ? d.toLocaleTimeString(undefined, { timeStyle: "short" }) : d.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
};

export const AgentsDialog: React.FC<AgentsDialogProps> = ({
  loadHarnesses,
  createAgent,
  updateAgent,
  onClose,
  edit,
  onChanged,
  secrets,
  onOpenModels,
  machines,
  stale,
  loadModels,
  loadPackages,
  readPackage,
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
  // The package the form was filled from; null for a harness by itself.
  const [pkg, setPkg] = useState<AgentPackage | null>(kept?.current?.pkg ?? null);
  const [more, setMore] = useState(false);
  const key = useAgentKey(keys, edit?.key_id);
  // Someone changed the key's lines while the form was open.
  const [keyMoved, setKeyMoved] = useState(false);
  // What the service said of the key's new lines, for the reply to the save.
  const keyWarnings = useRef<string[]>([]);
  const descriptionId = useId();
  const roleInput = useRef<HTMLInputElement>(null);
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadHarnesses().then(
      (hs) => {
        if (!active) return;
        setHarnesses(hs);
        setForm(kept?.current?.form ?? (edit ? formOf(edit) : freshForm(hs)));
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
    if (kept && form) kept.current = { form, pkg };
  }, [kept, form, pkg]);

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
    setModelsError(null);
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

  // Each change keeps the form valid: an access the harness lacks moves to
  // its first, a model the access lacks moves to its first, and the name
  // follows until the person types one.
  const update = (patch: Partial<FormState>) =>
    setForm((cur) => {
      if (!cur) return cur;
      const f = { ...cur, ...patch };
      const h = hs.find((x) => x.name === f.harness);
      let acc = accessesOf(h).find((x) => x.kind === f.access && !x.disabled);
      if (!acc) {
        acc = firstAccess(h);
        f.access = acc?.kind ?? "";
      }
      if ("harness" in patch || "access" in patch) {
        // A model typed for OpenRouter stays when only the harness changes. One
        // typed for a subscription or a vendor's API key does not: another
        // harness has another vendor there.
        const ownVendor = f.access === "subscription" || f.access === "api";
        const keep =
          acc?.any_model &&
          cur.access === f.access &&
          f.model !== "" &&
          !(ownVendor && cur.harness !== f.harness);
        if (acc && !keep && !acc.models.includes(f.model))
          f.model = startModel(acc);
      }
      if (!f.named) f.name = autoName(f, hs);
      return f;
    });

  // Setup, the box and what was set of its key are not package fields, so a pick
  // keeps them. The person can change all of it before Create.
  const fillFrom = (p: AgentPackage | null, harness?: string) => {
    setPkg(p);
    setRoleError(null);
    const f = formFrom(p, hs);
    if (harness && harness !== f.harness) {
      const acc = firstAccess(hs.find((h) => h.name === harness));
      Object.assign(f, { harness, access: acc?.kind ?? "", model: startModel(acc) });
      f.name = autoName(f, hs);
    }
    setForm((cur) => (cur ? { ...f, home: cur.home, noBox: cur.noBox, lines: cur.lines } : f));
  };
  const packages = usePackages(editing ? undefined : loadPackages, readPackage, fillFrom);
  const readingPkg = packages.reading !== null;
  const pickFrom = (v: string) => {
    if (busy || roleBusy) return;
    const at = v.indexOf(":");
    const name = v.slice(at + 1);
    if (v.slice(0, at) === "package") return packages.pick(name);
    packages.pick(null);
    if (pkg) fillFrom(null, name);
    else update({ harness: name });
  };

  // Its key's lines: what it holds, or for a new agent what it gets when none
  // are sent, then what the person did. The service adds Copy's two to the key of
  // an agent that goes from Direct to Copy.
  const agentNow = form?.agentSaved ?? edit;
  const toCopy = !!agentNow && agentMode(agentNow) === "direct" && form?.mode === "copy";
  const heldLines = (p: KeyPolicy) => (toCopy ? withCopyLines(p) : p);
  const byDefault = editing ? heldLines(key.k?.policy ?? {}) : linesByDefault(form?.mode ?? DEFAULT_AGENT_MODE, pkg?.needs?.policy);
  const set = form?.lines ?? NOTHING_SET;
  const box: BoxSet = form ? boxSet(form) : { none: false };
  const lines = linesNow(set, byDefault, box);
  // The lines it is to hold, when they are not what it would hold anyway.
  const wanted: KeyPolicy | null = "policy" in lines && !samePolicy(lines.policy, byDefault) ? lines.policy : null;
  // A change of its lines waits for the key: it is made from what the key holds.
  const keyWaits = !!edit?.key_id && !!keys && (anySet(set) || box.set !== undefined) && key.offered !== false && !key.read && !key.error;

  // What is behind More opens by itself once one of its fields is not at its
  // default: a package's own values are, for an agent made from it.
  const start = form && formFrom(pkg, hs);
  // A package that names a harness which works here has it behind More; any
  // other choice of harness is in sight, under From.
  const takes = pkg ? harnessesOf(pkg) : undefined;
  const fixesHarness = !!pkg && takes === undefined && start?.harness === pkg.spec.harness;
  const moreSet =
    !!form &&
    !!start &&
    (form.description !== start.description ||
      form.access !== (accessFor(pkg, harness)?.kind ?? "") ||
      form.home !== DEFAULT_AGENT_HOME ||
      form.mode !== start.mode ||
      form.noBox ||
      (fixesHarness && form.harness !== start.harness));
  useEffect(() => {
    if (moreSet) setMore(true);
  }, [moreSet]);
  const moreOpen = more || moreSet;

  const fields = (f: FormState): AgentFields => {
    // Mode is always sent: POST /api/v0/agents requires it.
    const out: AgentFields = {
      name: f.name.trim(),
      harness: f.harness,
      access: f.access,
      mode: f.mode,
    };
    // Home is sent on create only: the service refuses a change on PUT.
    if (!editing) out.home = f.home;
    if (f.noBox) out.box = "none";
    else if (edit?.box) out.box = "";
    if (f.model.trim()) out.model = f.model.trim();
    // On an edit an empty description is sent, so it clears a stored one;
    // a new agent sends one only when given.
    const description = f.description.trim();
    if (description || editing) out.description = description;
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
      // Import just the two fields; keep the person's model, mode and setup.
      setForm((cur) => cur && { ...cur, ...role, named: true });
    } catch (err) {
      setRoleError((err as Error).message);
    } finally {
      setRoleBusy(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || busy || readingPkg || roleBusy || keyWaits) return;
    if (!form.name.trim()) {
      setError("Give the agent a name.");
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
    if (edit?.key_id && anySet(form.lines) && !key.k?.policy && key.offered && !form.unread) {
      setError(key.k ? policyWords(undefined).join(" ") : (key.error ?? notListed(edit.key_id)));
      return;
    }
    setBusy(true);
    setError(null);
    setKeyMoved(false);
    let saved: SavedAgent | null = null;
    // The key as it is now, when that is what it was to be; else null, and the
    // form shows it, or that it could not be read, for the person to save again.
    const readKey = async (was?: KeyPolicy): Promise<ApiKey | null> => {
      let why: string | undefined;
      const k = await key.again().catch((e: Error) => {
        why = e.message;
        return undefined;
      });
      setForm((cur) => cur && { ...cur, unread: k?.policy ? undefined : { was } });
      if (k?.policy && was && samePolicy(k.policy, was)) return k;
      if (k?.policy) setKeyMoved(true);
      else setError((cur) => cur ?? why ?? (k ? policyWords(undefined).join(" ") : notListed(edit!.key_id!)));
      return null;
    };
    // Writes k as the form has its lines, if it does not hold them.
    const writeKey = async (k: ApiKey) => {
      const next = linesNow(set, k.policy!, box);
      if (!("policy" in next) || samePolicy(next.policy, k.policy!)) return null;
      const now = await keys!.update(k.id, k.version ?? 1, next.policy);
      keyWarnings.current = now.warnings ?? [];
      key.setKey(now);
      return now.policy ?? next.policy;
    };
    try {
      let k = key.k;
      if (form.unread || form.half === "agent") {
        k = (await readKey(k?.policy ?? form.unread?.was)) ?? undefined;
        if (!k) return;
      }
      if (!editing) {
        const body = pkg ? fromPackageBody(pkg, fields(form)) : fields(form);
        // A sent policy takes the place of the default lines, whole.
        saved = await createAgent(wanted ? { ...body, policy: wanted } : body);
      } else if (toCopy && k?.policy) {
        // The agent first: the service adds Copy's lines to its key as it saves
        // it, and one of them may be a line the person took out.
        const put = await updateAgent(editing, fields(form));
        setForm((cur) => cur && { ...cur, half: "agent", agentSaved: put, boxWas: { ...cur.boxWas, mode: cur.mode } });
        k = (await readKey(withCopyLines(k.policy))) ?? undefined;
        if (!k) return;
        const held = (await writeKey(k)) ?? k.policy!;
        // What the service says of the mode is of both its lines.
        saved = samePolicy(withCopyLines(held), held) ? put : { ...put, warnings: put.warnings?.filter((w) => !w.startsWith("mode: ")) };
      } else {
        // The key first: a change it refuses leaves the agent as it was.
        const held = k?.policy && ((await writeKey(k)) ?? (form.half === "agent" && k.policy));
        if (held) setForm((cur) => cur && { ...cur, half: "key", boxWas: { noBox: cur.noBox, mode: cur.mode }, lines: "text" in cur.lines ? { ...cur.lines, over: held } : cur.lines });
        saved = await updateAgent(editing, fields(form));
      }
    } catch (err) {
      if (isStale(err)) {
        setError(err.stale.words);
        setForm((cur) => cur && { ...cur, half: cur.half === "key" ? undefined : cur.half });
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

  const count = listed ? `${listed.models.length} ${listed.models.length === 1 ? "model" : "models"}` : "";
  // Where the list came from, how long it is and when it was read: its hover.
  const listTitle = listed
    ? [`From ${sourceText(listed.source, hName, apiKey ? access?.key_name : undefined)}`, openRouter && count, listed.fetched_at && `updated ${when(listed.fetched_at)}`].filter(Boolean).join(" · ")
    : undefined;
  const listSaid = modelsBusy
    ? LOADING
    : modelsError
      ? modelsError
      : listed && listed.models.length === 0 && listed.source !== "fixed"
        ? openRouter
          ? listed.error || OPENROUTER_EMPTY
          : access?.kind !== "api" && access?.key_name
            ? `No list of ${hName}'s models yet. Type a model id above.`
            : // The placeholder says an empty model is the tool's default.
              `No list of ${hName}'s models yet.`
        : (listed?.error ?? "");
  const listRefresh = !!listed && listed.source !== "fixed";

  // From: the harnesses, then the packages. A package that leaves its harness
  // open, or names one that does not work here, has the harness under it.
  const madeFrom = edit ? madeFromOf(edit) : null;
  const offeredHarnesses = hs.filter((h) => holdsModel(h) && (!h.disabled || h.name === form?.harness));
  const notHere = `Not installed where ${PRODUCT} runs`;
  const grouped = packages.list.length > 0;
  const fromOptions: Option[] = [
    ...offeredHarnesses.map((h) => ({
      value: `harness:${h.name}`,
      label: harnessName(h.name, h.label),
      hint: h.found ? undefined : "not installed",
      disabled: !usable(h),
      group: grouped ? "Harnesses" : undefined,
    })),
    ...packages.list.map((p) => ({
      value: `package:${p.package}`,
      label: p.title || p.package,
      hint: `v${p.version}`,
      detail: p.summary || undefined,
      group: "Packages",
    })),
  ];
  const underFrom = offeredHarnesses.filter((h) => !takes || takes.includes(h.name) || h.name === form?.harness);
  const showHarness = !!madeFrom || (!!pkg && !readingPkg && !fixesHarness && (takes === undefined || underFrom.length > 1));
  const harnessSeg = form && (
    <div className="nd-field">
      <FieldLabel name="Harness" />
      <Seg
        label="Harness"
        dataKey="harness"
        value={form.harness}
        options={(pkg ? underFrom : offeredHarnesses).map((h) => ({
          value: h.name,
          label: harnessName(h.name, h.label),
          disabled: !usable(h),
          title: !h.found ? notHere : undefined,
        }))}
        onChange={(v) => update({ harness: v })}
      />
    </div>
  );
  // From of an agent on edit picks its harness alone.
  const fromLabel = editing && !madeFrom ? "Harness" : "From";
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
      className="agents-dialog agent-form"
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
                <label>
                  <FieldLabel name="Name" />
                  <input
                    name="name"
                    type="text"
                    value={form.name}
                    onChange={(e) =>
                      update({ name: e.target.value, named: true })
                    }
                    placeholder="A short name"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                <div className="nd-field ad-from-field">
                  <FieldLabel name={fromLabel} />
                  {madeFrom ? (
                    <MadeFrom agent={edit!} />
                  ) : (
                    <Select
                      name="from"
                      label={fromLabel}
                      value={packages.reading !== null ? `package:${packages.reading}` : pkg ? `package:${pkg.package}` : `harness:${form.harness}`}
                      disabled={busy || roleBusy}
                      onChange={pickFrom}
                      options={fromOptions}
                    />
                  )}
                  {readingPkg && <Loading />}
                  {packages.error && <Notice kind="error">{packages.error}</Notice>}
                  {harness && !harness.found && <Status state="needs" reason={notHere} />}
                </div>
                {showHarness && harnessSeg}
                <label>
                  <FieldLabel name="Model" optional />
                  {access?.any_model ? (
                    <Combo
                      name="model"
                      label="Model"
                      value={form.model}
                      onChange={(v) => update({ model: v })}
                      placeholder={
                        access.kind === "openrouter"
                          ? "an OpenRouter model id"
                          : access.kind !== "api" && access.key_name
                            ? "a model id"
                            : `${hName}'s default`
                      }
                      suggestions={offered}
                      labels={modelLabels}
                      choices={orChoices}
                    />
                  ) : (
                    <Select
                      name="model"
                      label="Model"
                      value={form.model}
                      onChange={(v) => update({ model: v })}
                      options={[
                        ...(access?.models ?? []).map((m) => ({ value: m, label: m })),
                        ...(form.model && !(access?.models ?? []).includes(form.model)
                          ? [{ value: form.model, label: form.model }]
                          : []),
                        { value: "", label: "Harness default" },
                      ]}
                    />
                  )}
                  {loadModels && access?.any_model && (listSaid || listRefresh) && (
                    <span className="nd-note ad-models" data-source={listed?.source ?? ""} title={listTitle}>
                      {listSaid}{" "}
                      {listRefresh && (
                        <Button kind="secondary" small className="ad-models-refresh" onClick={() => readModels(true)} disabled={modelsBusy}>
                          Refresh
                        </Button>
                      )}
                    </span>
                  )}
                </label>
                {usesOwnLogin(access) && form.harness && (
                  <OwnSignInCard
                    harness={form.harness}
                    name={hName}
                    machines={machines}
                  />
                )}
                {secrets && openRouter && <KeyCard vendor="openrouter" secrets={secrets} onOpen={onOpenModels} />}
                {secrets && apiKey && access?.key_name && <KeyCard vendor={access.key_name} secrets={secrets} onOpen={onOpenModels} />}
                {keys && (!editing || edit?.key_id) && (
                  <AgentKey
                    at={key}
                    keyId={edit?.key_id}
                    lines={lines}
                    onMay={(action, may) => setForm((cur) => cur && { ...cur, lines: pressMay(cur.lines, action, may, boxless(cur)) })}
                    said={error}
                    onText={(text) => setForm((cur) => cur && { ...cur, lines: { text, over: "text" in cur.lines ? cur.lines.over : byDefault } })}
                  />
                )}
                {!keyMoved && typedOver}
                {/* It folds only what is at its default, so a set value is never out
                    of sight. */}
                {!moreSet && (
                  <div>
                    <Button kind="link" className="ad-more" aria-expanded={moreOpen} onClick={() => setMore((v) => !v)}>
                      {moreOpen ? "Less" : "More"}
                    </Button>
                  </div>
                )}
                {moreOpen && (
                  <>
                    {fixesHarness && !readingPkg && underFrom.length > 1 && harnessSeg}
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
                        rows={4}
                        value={form.description}
                        onChange={(e) => update({ description: e.target.value })}
                        placeholder="What it is for, in a few words"
                        autoComplete="off"
                      />
                      {descriptionLeft(form.description) <= DESCRIPTION_CLOSE && (
                        <span className="nd-note" role="status">{leftWords(descriptionLeft(form.description))}</span>
                      )}
                      {roleBusy && <span className="nd-note">Reading…</span>}
                      {roleError && <Notice kind="error" role="alert">{roleError}</Notice>}
                    </div>
                    <div className="nd-field">
                      <FieldLabel name="Access" />
                      <Seg
                        label="Access"
                        dataKey="access"
                        value={form.access}
                        options={accessesOf(harness)
                          .filter((x) => !x.disabled || x.kind === form.access)
                          .map((x) => ({
                            value: x.kind,
                            // One label per access kind, the same for every harness.
                            label: accessLabel(x.kind, x.label),
                            disabled: !!x.disabled,
                          }))}
                        onChange={(v) => update({ access: v })}
                      />
                    </div>
                    <div className="nd-field">
                      <FieldLabel name="Setup" />
                      <Seg
                        label="Setup"
                        dataKey="home"
                        value={form.home}
                        options={(["person", "agent"] as const).map((h) => ({
                          value: h,
                          label: HOME_WORD[h],
                          disabled: !!editing,
                          title: editing ? "Set when the agent was made" : undefined,
                        }))}
                        onChange={(v) => update({ home: v as AgentHome })}
                      />
                    </div>
                    <div className="nd-field">
                      <FieldLabel name="Mode" />
                      <Seg
                        label="Mode"
                        dataKey="mode"
                        value={form.mode}
                        options={(["direct", "copy"] as const).map((m) => ({ value: m, label: MODE_WORD[m] }))}
                        onChange={(v) => update({ mode: v as WorkspaceMode })}
                      />
                      <span className="nd-note">{MODE_NOTE[form.mode]}</span>
                    </div>
                    {/* In a copy the box always stays, so there is only an ask to take back. */}
                    {(form.mode === "direct" || form.noBox) && (
                      <div className="nd-field">
                        <FieldLabel name="Box" />
                        <Switch name="box" label="Runs with no box" on={form.noBox} onChange={(v) => update({ noBox: v, lines: pressBox(form.lines, v) })} />
                        <span className="nd-note">With no box, its commands can write outside your folder.</span>
                      </div>
                    )}
                  </>
                )}
              </fieldset>
            </DialogBody>
            <div className="nd-foot">
              {/* Not when what changed is this form's own save. */}
              {stale && !busy && !form.agentSaved && (
                <Notice kind="warn" className="ad-stale" role="status">
                  Changed elsewhere since you opened it. Saving writes what this form holds.
                </Notice>
              )}
              {error && (
                <Notice kind="error">
                  <WithCode text={error} />
                </Notice>
              )}
              {!busy && form.half === "key" && key.k && (
                <Notice kind="warn" className="key-saved">
                  Its key is saved, version {key.k.version}: {policyWords(key.k.policy).join(" ")} The agent is not.
                </Notice>
              )}
              {!busy && form.half === "agent" && (
                <Notice kind="warn" className="agent-half">
                  The agent is saved. Its key is not{key.k?.policy && !keyMoved ? `: ${policyWords(key.k.policy).join(" ")}` : "."}
                </Notice>
              )}
              {keyMoved && key.k && (typedOver || (
                <Notice kind="warn" className="key-stale">
                  Its lines now, version {key.k.version}: {policyWords(key.k.policy).join(" ")}{" "}
                  {"text" in form.lines ? "The lines you typed take their place." : anySet(form.lines) ? "The switches you set go on top." : box.set !== undefined && "Your change of the box goes on top."}
                </Notice>
              ))}
              <DialogActions>
                <Button kind="primary" type="submit" className="ad-save" disabled={busy || readingPkg || roleBusy || keyWaits || !form.harness || !form.access}>
                  {busy ? "Saving…" : editing ? "Save" : "Create agent"}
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

// The sign-in or the key an agent uses, as one row, when something is wrong with
// it: its name, and what.
const SignInRow: React.FC<{ name: string; state: StatusState; reason?: string; line?: string; action?: React.ReactNode; harness: string }> = ({
  name,
  state,
  reason,
  line,
  action,
  harness,
}) => (
  <Rows label={name} className="sign-in-row">
    <Row data-harness={harness} name={name} status={<Status state={state} reason={reason} />} line={line} actions={action} />
  </Rows>
);

// OwnSignInCard is an agent on a plan's sign-in, as the machines report it:
// its tool's own sign-in on each machine that runs turns. Nothing to connect
// here: the person signs in to the tool on that machine.
const OwnSignInCard: React.FC<{ harness: string; name: string; machines?: RunnerInfo[] }> = ({ harness, name, machines }) => {
  const own = ownSignIn(harness, machines);
  if (!own) return null;
  const on = (l: string[]) => l.join(", ");
  // What is wrong, with how to put it right. Before a machine has said the
  // tool is not signed in, nothing is known to be wrong.
  if (own.yes.length > 0) return null;
  const [state, reason, line]: [StatusState, string, string?] =
    own.no.length > 0
        ? ["needs", `Not signed in on ${on(own.no)}`, `Sign in to ${name} on ${on(own.no)}.`]
        : own.ineligible.length > 0
          ? // Signed in, with an account the vendor says cannot use the tool.
            ["needs", `On ${on(own.ineligible)}, ${ineligibleWords(harness)}`, `On ${on(own.ineligible)}, ${ineligibleWords(harness)}.`]
          : own.checking.length > 0
            ? ["checking", `Checking on ${on(own.checking)}`]
            : own.unknown.length > 0
              ? // No status command the runner reads.
                ["checking", `Can't check on ${on(own.unknown)}`]
              : own.offline.length > 0
                ? ["offline", `${on(own.offline)} offline`, `Bring ${on(own.offline)} online, or sign in to ${name} on another machine.`]
                : ["checking", "Can't check"];
  return <SignInRow harness={harness} name={`${name}'s sign-in`} state={state} reason={reason} line={line ?? reason} />;
};

// KeyCard is the key an agent on a key uses, with a link to Models, where it
// is set. The value is never typed here.
const KeyCard: React.FC<{ vendor: string; secrets: SecretStatus[]; onOpen?: () => void }> = ({ vendor, secrets, onOpen }) => {
  const st = secrets.find((x) => x.name === modelSecret(vendor));
  if (st?.set && !st.unusable) return null;
  const reason = !st?.set ? "Not set" : "It cannot be used. Set it again.";
  return (
    <SignInRow
      harness={vendor}
      name={MODEL_KEYS[vendor]?.label ?? `${vendor} API key`}
      state={!st?.set ? "needs" : "refused"}
      reason={reason}
      line={reason}
      action={
        onOpen && (
          <a className={buttonClass("secondary", true, "key-open")} href={PAGE_PATHS.models} onClick={follow(onOpen)}>
            Models
          </a>
        )
      }
    />
  );
};
