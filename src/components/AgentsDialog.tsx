import { anySet, ApiKey, ApiKeysApi, BoxSet, isStale, KeyPolicy, linesByDefault, linesNow, NOTHING_SET, policyWords, pressBox, pressMay, samePolicy, SetLines, withCopyLines } from '../data/apiKeys';
import { AgentKey, notListed, useAgentKey } from './ApiKeys';
import React, { useEffect, useId, useRef, useState } from "react";
import { Button, Combo, ComboChoice, FieldLabel, Option, Seg, Select, Switch } from "./Controls";
import { Dialog, DialogActions, DialogBody } from "./Dialog";
import { KeyLinks, Loading, Notice, WithCode } from "./Notice";
import { accessLabel, AGENT_HELP, harnessName, KEPT, PRODUCT } from "../words";
import { agentMode, DEFAULT_AGENT_MODE, MODE_WORD } from "../data/agentMode";
import { agentHome, DEFAULT_AGENT_HOME, HOME_WORD } from "../data/agentHome";
import { AccessOption, AgentFields, AgentHome, Harness, ModelList, modeOf, ProviderInfo, RunnerInfo, SavedAgent, SecretStatus, WorkspaceMode } from "../types";
import { Status } from "./Icons";
import { MODEL_KEYS, modelKeyLabel, modelSecret } from "../data/modelKeys";
import { CHANGED_ELSEWHERE, SecretField, SecretSave } from "./SecretField";
import { ineligibleWords, ownSignIn, usesOwnLogin } from "./SignInDot";
import { OPENROUTER_EMPTY, orderModels } from "../data/openRouterModels";
import { AgentCreate, AgentPackage, fromPackageBody, given, harnessesOf, madeFromOf, PackageSummary, startsOf } from "../data/packages";
import { MadeFrom, usePackages } from "./PackagePicker";
import { readRoleFile } from "../data/roleFile";

// The New agent form, and the same form to edit a saved agent: one flat form, each
// choice above what depends on it, and what it reveals right under it, so a choice
// never changes what is above it. From (a harness, or a package; on edit Harness),
// Name (it follows From until the person types one), Access (only what that harness
// offers) with what is wrong with it, Model, Description, Mode (data/agentMode.ts)
// and whether it runs with no box, what its key may, and Setup (data/agentHome.ts;
// set on create, a fact on edit). Only what works is offered: a harness or an access
// the service marks not available is left out. A field's help is on hover over its
// label (words.ts AGENT_HELP). The agents themselves are listed in the left column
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
  // The machines and what each reports of its CLIs' own sign-ins: an agent
  // on a plan uses its tool's own sign-in on the machine that runs the turn.
  machines?: RunnerInfo[];
  // The agent on edit was changed elsewhere since the form opened.
  stale?: boolean;
  // Provider revision: when this changes, harnesses are re-loaded
  // (including custom providers via withProviders) while the form state
  // stays as the person left it.
  providerRevision?: number;
  // The models a harness's access can use now (GET /api/v0/harnesses/<h>/
  // models), offered beside the harness's own. For OpenRouter this is the
  // AgentBus catalogue (control fetches OpenRouter server-side). Absent: only
  // the harness's own model ids; typing an id still works.
  loadModels?: (harness: string, access: string, refresh?: boolean) => Promise<ModelList>;
  // The models a custom provider offers, read straight from its base URL
  // (<url>/v1/models), used when the access lists none of its own.
  loadProviderModels?: (url: string) => Promise<string[]>;
  // The custom providers the service keeps, keyed here by name: each may be
  // an access kind and carries a base URL.
  providers?: ProviderInfo[] | null;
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
  // The name the person typed, once they did (named). Until then it follows From.
  name: string;
  named: boolean;
  // Of the fields a package fills, those the person set: a change of From keeps
  // them, and gives the others the new choice's own.
  set: Partial<Record<"access" | "model" | "description" | "mode", boolean>>;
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
  return (acc.models ?? [])[0] ?? "";
}

function freshForm(harnesses: Harness[]): FormState {
  const h = harnesses.find(usable);
  const acc = firstAccess(h);
  return {
    harness: h?.name ?? "",
    access: acc?.kind ?? "",
    model: startModel(acc),
    // No variable: the OpenRouter key is set on Models only. Control
    // still reads the variable an agent saved before names.
    keyEnv: "",
    name: "",
    named: false,
    set: {},
    description: "",
    mode: DEFAULT_AGENT_MODE,
    noBox: false,
    home: DEFAULT_AGENT_HOME,
    lines: NOTHING_SET,
    boxWas: { noBox: false, mode: DEFAULT_AGENT_MODE },
  };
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
    // All of a saved agent is as a person set it.
    set: { access: true, model: true, description: true, mode: true },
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

// A model of a subscription or a vendor's API key is that harness's own: another
// harness has another vendor there. OpenRouter's ids are the same on each.
const ownVendor = (access?: string) => access === "subscription" || access === "api";

// formFrom puts a package's fields over a blank form: each field the package
// gives (its own value, or its input's default or first choice), where the
// harness and access work here. What it leaves open keeps the blank form's value.
// harness: the one picked, in place of the choice's first.
function formFrom(p: AgentPackage | null, hs: Harness[], harness?: string): FormState {
  const f = freshForm(hs);
  const first = (p ? startsOf(p, "harness") : []).map((n) => hs.find((x) => x.name === n && usable(x))).find(Boolean) ?? hs.find((x) => x.name === f.harness);
  const h = hs.find((x) => x.name === harness) ?? first;
  const acc = accessFor(p, h);
  Object.assign(f, { harness: h?.name ?? "", access: acc?.kind ?? "", model: startModel(acc) });
  if (!p) return f;
  const model = given(p, "model");
  if (model !== undefined && (h === first || !ownVendor(acc?.kind) || acc?.models?.includes(model))) f.model = model;
  f.description = given(p, "description") ?? "";
  const mode = given(p, "mode");
  if (mode) f.mode = modeOf({ mode });
  return f;
}

// moved is the form after a change of From, of its harness or of its access. What
// the person set stays, where the new choice can hold it. The rest is the new
// choice's own, so nothing of the last package is left behind. A field put back to
// what the last choice (was) gave is not one the person set.
function moved(cur: FormState, was: AgentPackage | null, p: AgentPackage | null, hs: Harness[], to: { harness?: string; access?: string }): FormState {
  const own = formFrom(p, hs, to.harness);
  const old = formFrom(was, hs, cur.harness);
  const oldModel = cur.access === old.access ? old.model : startModel(accessesOf(hs.find((x) => x.name === cur.harness)).find((x) => x.kind === cur.access));
  const set = {
    model: !!cur.set.model && cur.model !== oldModel,
    description: !!cur.set.description && cur.description !== old.description,
    mode: !!cur.set.mode && cur.mode !== old.mode,
  };
  const offers = accessesOf(hs.find((x) => x.name === own.harness));
  const find = (kind?: string) => offers.find((x) => x.kind === kind && !x.disabled);
  const picked = find(to.access) ?? (cur.set.access ? find(cur.access) : undefined);
  const acc = picked ?? find(own.access);
  const access = acc?.kind ?? "";
  const same = cur.harness === own.harness && cur.access === access;
  const keepModel =
    set.model &&
    (same || !!acc?.models?.includes(cur.model) || (!!acc?.any_model && cur.access === access && cur.model !== "" && !ownVendor(access)));
  return {
    ...cur,
    harness: own.harness,
    access,
    model: keepModel ? cur.model : access === own.access ? own.model : startModel(acc),
    description: set.description ? cur.description : own.description,
    mode: set.mode ? cur.mode : own.mode,
    set: { ...cur.set, ...set, access: !!picked, model: keepModel },
  };
}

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
  providerRevision,
  loadModels,
  loadProviderModels,
  providers,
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

  // Providers changed elsewhere: reload the harnesses so their access options
  // include the new set, without replacing the form the person is editing.
  const seenProviders = useRef(providerRevision);
  useEffect(() => {
    if (seenProviders.current === providerRevision) return;
    seenProviders.current = providerRevision;
    let active = true;
    loadHarnesses().then(
      (hs) => {
        if (!active) return;
        setHarnesses(hs);
        setLoadError(null);
      },
      (err: Error) => active && setLoadError(err.message),
    );
    return () => {
      active = false;
    };
  }, [loadHarnesses, providerRevision]);

  // The list of models for the form's harness and access, read when either
  // changes; a typed name is still taken, and none is the tool's default.
  // OpenRouter uses the same AgentBus route: control fetches OpenRouter.
  const [models, setModels] = useState<ModelList | null>(null);
  const [modelsBusy, setModelsBusy] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  // The models a custom provider offers, read straight from its base URL when
  // the access lists none of its own.
  const [providerModels, setProviderModels] = useState<string[]>([]);
  const [providerModelsBusy, setProviderModelsBusy] = useState(false);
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
  // The base URL of the custom provider behind this access, when it is one:
  // its models are read straight from <url>/v1/models.
  const provider = providers?.find((p) => p.name === form?.access);
  const providerUrl = provider?.url;

  // Read the provider's models straight from its base URL when the access
  // lists none of its own: a typed id still works while (or if) it fails.
  const providerSeq = useRef(0);
  useEffect(() => {
    if (!loadProviderModels || !providerUrl) return;
    if ((access?.models ?? []).length > 0) return;
    const mine = ++providerSeq.current;
    setProviderModelsBusy(true);
    loadProviderModels(providerUrl)
      .then(
        (ids) => {
          if (mine !== providerSeq.current) return;
          setProviderModels(ids);
        },
        () => {
          if (mine !== providerSeq.current) return;
          // The provider cannot be read: the field keeps no suggestions.
        },
      )
      .finally(() => {
        if (mine === providerSeq.current) setProviderModelsBusy(false);
      });
    return () => {
      providerSeq.current++;
    };
    // The provider's list follows its URL and the access's own models.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerUrl, access?.models, loadProviderModels]);

  const update = (patch: Partial<FormState>) => setForm((cur) => cur && { ...cur, ...patch });
  // A field the person set, which a change of From keeps.
  const setOwn = (patch: Partial<Pick<FormState, "model" | "description" | "mode">>) =>
    setForm((cur) => cur && { ...cur, ...patch, set: { ...cur.set, ...Object.fromEntries(Object.keys(patch).map((k) => [k, true])) } });
  const move = (to: { harness?: string; access?: string }) => setForm((cur) => cur && moved(cur, pkg, pkg, hs, { harness: cur.harness, ...to }));

  // The name, Setup, the box and what was set of its key are not a package's to
  // give, so a pick leaves them.
  const fillFrom = (p: AgentPackage | null, harness?: string) => {
    setPkg(p);
    setRoleError(null);
    setForm((cur) => cur && moved(cur, pkg, p, hs, { harness }));
  };
  const packages = usePackages(editing ? undefined : loadPackages, readPackage, fillFrom);
  const readingPkg = packages.reading !== null;
  const pickFrom = (v: string) => {
    if (busy || roleBusy) return;
    const at = v.indexOf(":");
    const name = v.slice(at + 1);
    if (v.slice(0, at) === "package") return packages.pick(name);
    packages.pick(null);
    fillFrom(null, name);
  };

  // The name: what the person typed, else From's own, or a free one near it. It
  // holds still while a save is in flight: the new agent may be listed before it
  // is answered.
  const suggested = freeName(pkg ? pkg.title || given(pkg, "name") || pkg.package : hName, agents ?? []);
  const lastSuggested = useRef(suggested);
  useEffect(() => {
    if (!busy) lastSuggested.current = suggested;
  }, [busy, suggested]);
  const name = !form ? "" : form.named ? form.name : busy ? lastSuggested.current : suggested;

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

  // The harnesses a package that leaves its harness open takes. One that names a
  // harness which works here has no choice of it.
  const takes = pkg ? harnessesOf(pkg) : undefined;
  const fixesHarness = !!pkg && takes === undefined && formFrom(pkg, hs).harness === pkg.spec.harness;

  const fields = (f: FormState): AgentFields => {
    // Mode is always sent: POST /api/v0/agents requires it.
    const out: AgentFields = {
      name: name.trim(),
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
      setForm((cur) => cur && { ...cur, ...role, named: true, set: { ...cur.set, description: true } });
    } catch (err) {
      setRoleError((err as Error).message);
    } finally {
      setRoleBusy(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || busy || readingPkg || roleBusy || keyWaits || keyTyped === "saving") return;
    if (!name.trim()) {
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

  // What the Model field offers: the harness's own, then the list read now,
  // then a custom provider's models read straight from its base URL when the
  // access lists none of its own.
  const listed = models && models.harness === form?.harness && models.access === form?.access ? models : null;
  const offered = [...(access?.models ?? []), ...providerModels];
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
  const noList = (modelsBusy || providerModelsBusy) ? <Loading /> : none && !openRouter ? <span className="menu-none">No list of {hName}'s models yet.{needsModel && " Type a model id."}</span> : undefined;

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
    <div className="under">
      <FieldLabel name="Harness" help={AGENT_HELP.harness} />
      <Seg
        label="Harness"
        help={AGENT_HELP.harness}
        dataKey="harness"
        value={form.harness}
        options={(pkg ? underFrom : offeredHarnesses).map((h) => ({
          value: h.name,
          label: harnessName(h.name, h.label),
          disabled: !usable(h),
          title: !h.found ? notHere : undefined,
        }))}
        onChange={(v) => move({ harness: v })}
      />
    </div>
  );
  // From of an agent on edit picks its harness alone.
  const fromLabel = editing && !madeFrom ? "Harness" : "From";
  const fromHelp = editing ? (madeFrom ? undefined : AGENT_HELP.harness) : AGENT_HELP.from;
  // Access, and what is wrong with it. One access is no choice, so only a fault shows.
  const offers = accessesOf(harness).filter((x) => !x.disabled || x.kind === form?.access);
  const signIn = form && usesOwnLogin(access) ? signInFault(form.harness, hName, machines) : null;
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
                <div className="nd-field ad-from-field">
                  <FieldLabel name={fromLabel} help={fromHelp} />
                  {madeFrom ? (
                    <MadeFrom agent={edit!} />
                  ) : (
                    <Select
                      name="from"
                      label={fromLabel}
                      help={fromHelp}
                      value={packages.reading !== null ? `package:${packages.reading}` : pkg ? `package:${pkg.package}` : `harness:${form.harness}`}
                      disabled={busy || roleBusy}
                      onChange={pickFrom}
                      options={fromOptions}
                    />
                  )}
                  {readingPkg && <Loading />}
                  {packages.error && <Notice kind="error">{packages.error}</Notice>}
                  {harness && !harness.found && <Status state="needs" reason={notHere} />}
                  {showHarness && harnessSeg}
                </div>
                <label>
                  <FieldLabel name="Name" help={AGENT_HELP.name} />
                  <input
                    name="name"
                    type="text"
                    value={name}
                    onChange={(e) => update({ name: e.target.value, named: true })}
                    // A name From gave is there to type over.
                    onFocus={(e) => !form.named && e.currentTarget.select()}
                    aria-description={AGENT_HELP.name}
                    placeholder="A short name"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                {(offers.length > 1 || signIn || noKey || keyChanged) && (
                  <div className="nd-field ad-access" ref={accessRef}>
                    {offers.length > 1 && (
                      <>
                        <FieldLabel name="Access" help={AGENT_HELP.access} />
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
                        label={access?.label}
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
                    <FieldLabel name="Model" optional={!needsModel} help={AGENT_HELP.model} />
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
                        help={AGENT_HELP.model}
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
                <div className="nd-field">
                  <FieldLabel name="Mode" help={AGENT_HELP.mode} />
                  <Seg
                    label="Mode"
                    help={AGENT_HELP.mode}
                    dataKey="mode"
                    value={form.mode}
                    options={(["direct", "copy"] as const).map((m) => ({ value: m, label: MODE_WORD[m] }))}
                    onChange={(v) => setOwn({ mode: v as WorkspaceMode })}
                  />
                  {/* In a copy the box always stays, so there is only an ask to take back. */}
                  {(form.mode === "direct" || form.noBox) && (
                    <div className="may-row box-row">
                      <Switch name="box" label="Runs with no box" title={AGENT_HELP.box} on={form.noBox} onChange={(v) => update({ noBox: v, lines: pressBox(form.lines, v) })} />
                    </div>
                  )}
                  {boxless(form) && (
                    <Notice kind="warn" className="box-warn">
                      With no box, its commands can write outside your folder.
                    </Notice>
                  )}
                </div>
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
                <div className="nd-field">
                  <FieldLabel name="Setup" help={AGENT_HELP.setup} />
                  {editing ? (
                    <span className="ad-fixed">{HOME_WORD[form.home]}</span>
                  ) : (
                    <Seg
                      label="Setup"
                      help={AGENT_HELP.setup}
                      dataKey="home"
                      value={form.home}
                      options={(["person", "agent"] as const).map((h) => ({ value: h, label: HOME_WORD[h] }))}
                      onChange={(v) => update({ home: v as AgentHome })}
                    />
                  )}
                </div>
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
              {keyFirst && keyTyped === "typed" && keyVendor && <Notice kind="error" className="key-first">Save the {modelKeyLabel(keyVendor)} first, or clear the field.</Notice>}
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
                <Button kind="primary" type="submit" className="ad-save" disabled={busy || readingPkg || roleBusy || keyWaits || keyTyped === "saving" || !form.harness || !form.access}>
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

// What is wrong with the sign-in of an agent on a plan, as the machines report it,
// with how to put it right: its tool's own sign-in on each machine that runs turns.
// Nothing while it is signed in on one, or a machine has not said yet. fault:
// false where nothing can check it, which is not the same as not signed in.
function signInFault(harness: string, name: string, machines?: RunnerInfo[]): { text: string; fault: boolean } | null {
  const own = ownSignIn(harness, machines);
  if (!own || own.yes.length > 0) return null;
  const on = (l: string[]) => l.join(", ");
  if (own.no.length > 0) return { fault: true, text: `Sign in to ${name} on ${on(own.no)}.` };
  // Signed in, with an account the vendor says cannot use the tool.
  if (own.ineligible.length > 0) return { fault: true, text: `On ${on(own.ineligible)}, ${ineligibleWords(harness)}.` };
  if (own.checking.length > 0) return null;
  // No status command the runner reads.
  if (own.unknown.length > 0) return { fault: false, text: `Can't check ${name}'s sign-in on ${on(own.unknown)}.` };
  if (own.offline.length > 0) return { fault: true, text: `Bring ${on(own.offline)} online, or sign in to ${name} on another machine.` };
  return { fault: false, text: `Can't check ${name}'s sign-in.` };
}

// MissingKey is the model key an agent on a key needs, when none is stored or the
// one stored cannot be used: the field that sets it on the Models page.
const MissingKey: React.FC<{
  vendor: string;
  label?: string;
  status?: SecretStatus;
  save?: AgentsDialogProps["saveSecret"];
  onPending: React.ComponentProps<typeof SecretField>["onPending"];
}> = ({ vendor, label, status, save, onPending }) => {
  const text = MODEL_KEYS[vendor]?.label ?? label ?? `${vendor} API key`;
  const help = `${status?.set ? "" : "None is stored yet. "}${KEPT} It is listed in Keys, where you can change it.`;
  const fault = status?.set ? "It cannot be used. Set it again." : !save && "Not set.";
  return (
    <div className="under ad-key" data-secret={modelSecret(vendor)}>
      <FieldLabel name={text} help={help} />
      {fault && <Notice kind="warn">{fault}</Notice>}
      {save && <SecretField name={modelSecret(vendor)} label={text} help={help} placeholder={MODEL_KEYS[vendor]?.placeholder} status={status} {...save} onPending={onPending} />}
    </div>
  );
};
