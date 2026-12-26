import { ApiKeysApi, policyWords } from '../data/apiKeys';
import { AgentKey, LineDrafts } from './ApiKeys';
import React, { useEffect, useRef, useState } from "react";
import { Button, buttonClass, Combo, ComboChoice, FieldLabel, Seg, Select, Switch } from "./Controls";
import { Dialog, DialogActions } from "./Dialog";
import { KeyLinks, Loading, Notice } from "./Notice";
import { accessLabel, harnessName, MODE_NOTE, PRODUCT } from "../words";
import { agentMode, DEFAULT_AGENT_MODE, MODE_WORD } from "../data/agentMode";
import { agentHome, DEFAULT_AGENT_HOME, HOME_WORD } from "../data/agentHome";
import { AccessOption, AgentFields, AgentHome, Harness, ModelList, modeOf, RunnerInfo, SavedAgent, SecretStatus, WorkspaceMode } from "../types";
import { Status, type StatusState } from "./Icons";
import { Row, Rows } from "./Row";
import { MODEL_KEYS, modelSecret } from "../data/modelKeys";
import { follow, PAGE_PATHS } from "../page";
import { ineligibleWords, ownSignIn, usesOwnLogin } from "./SignInDot";
import { OPENROUTER_EMPTY, orderModels } from "../data/openRouterModels";
import { AgentCreate, AgentPackage, fromPackageBody, given, PackageSummary, startsOf } from "../data/packages";
import { MadeFrom, PackagePicker } from "./PackagePicker";
import { readRoleFile } from "../data/roleFile";

// The "+ Agent" form, and the same form to edit a saved agent: Name (filled
// from harness and model until the person types one) and Description first,
// then Mode (data/agentMode.ts; Direct for a new agent), then whether it runs
// with no box, then Setup
// (data/agentHome.ts; set on create, read-only on edit),
// then Harness, then Access (only what that harness offers), then Model (what
// that harness and access offer; any id for OpenRouter). Only what works is offered: a
// harness or an access the service marks not available is left out. The agents themselves
// are listed in the left column (AgentsColumn), which edits and removes them.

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
  // Provider revision: when this changes, harnesses are re-loaded
  // (including custom providers via withProviders) while the form state
  // stays as the person left it.
  providerRevision?: number;
  // The models a harness's access can use now (GET /api/v0/harnesses/<h>/
  // models), offered beside the harness's own. For OpenRouter this is the
  // AgentBus catalogue (control fetches OpenRouter server-side). Absent: only
  // the harness's own model ids; typing an id still works.
  loadModels?: (harness: string, access: string, refresh?: boolean) => Promise<ModelList>;
  // The agent packages a new agent can start from, and one read whole
  // (PackagePicker). Absent: no Package field.
  loadPackages?: () => Promise<PackageSummary[]>;
  readPackage?: (name: string) => Promise<AgentPackage>;
  // AgentBus's own keys: the agent's key's lines and what it inherits.
  // Absent: a service whose keys hold no lines.
  keys?: ApiKeysApi;
  drafts?: LineDrafts;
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
}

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
  return (acc.models ?? [])[0] ?? "";
}

function freshForm(harnesses: Harness[]): FormState {
  const h = harnesses.find(usable);
  const acc = firstAccess(h);
  const f: FormState = {
    harness: h?.name ?? "",
    access: acc?.kind ?? "",
    model: startModel(acc),
    // No variable: the OpenRouter key is pasted in Settings only. Control
    // still reads the variable an agent saved before names.
    keyEnv: "",
    name: "",
    named: false,
    description: "",
    mode: DEFAULT_AGENT_MODE,
    noBox: false,
    home: DEFAULT_AGENT_HOME,
  };
  f.name = autoName(f, harnesses);
  return f;
}

function formOf(a: SavedAgent): FormState {
  return {
    harness: a.harness,
    access: a.access,
    model: a.model ?? "",
    keyEnv: a.key_env ?? "",
    name: a.name,
    named: true,
    description: a.description ?? "",
    mode: agentMode(a) ?? "copy",
    noBox: a.box === "none",
    home: agentHome(a),
  };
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
  providerRevision,
  loadModels,
  loadPackages,
  readPackage,
  keys,
  drafts,
  kept,
}) => {
  const [harnesses, setHarnesses] = useState<Harness[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The form, once the harnesses are known.
  const [form, setForm] = useState<FormState | null>(null);
  const editing = edit?.id ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Its key's lines have a Save of their own. Lines typed here and not saved go
  // when the form is cancelled; those another page holds stay.
  const [heldLines] = useState(() => !!edit?.key_id && !!drafts?.has(edit.key_id));
  const cancel = () => {
    if (edit?.key_id && !heldLines) drafts?.delete(edit.key_id);
    onClose();
  };
  // The package the form was filled from; null starts blank, as before.
  const [pkg, setPkg] = useState<AgentPackage | null>(kept?.current?.pkg ?? null);
  // True while a chosen package is still being read: Create waits for it so
  // the form never sends Blank or the previous package while the new one loads.
  const [readingPkg, setReadingPkg] = useState(false);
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
        if (acc && !keep && !(acc.models ?? []).includes(f.model))
          f.model = startModel(acc);
      }
      if (!f.named) f.name = autoName(f, hs);
      return f;
    });

  // fillFrom puts a package's fields over a blank form: each field the
  // package gives (its own value, or its input's default or first choice),
  // where the harness and access work here. What it leaves open keeps the
  // blank form's value. Setup and the box are not package fields, so the pick
  // keeps the person's choice. The person can change all of it before Create.
  const fillFrom = (p: AgentPackage | null) => {
    setPkg(p);
    setRoleError(null);
    const f = freshForm(hs);
    if (form) Object.assign(f, { home: form.home, noBox: form.noBox });
    if (p) {
      const h = startsOf(p, "harness").map((n) => hs.find((x) => x.name === n && usable(x))).find(Boolean);
      if (h && h.name !== f.harness) {
        f.harness = h.name;
        f.access = firstAccess(h)?.kind ?? "";
        f.model = startModel(firstAccess(h));
      }
      const accs = accessesOf(hs.find((x) => x.name === f.harness));
      const acc = startsOf(p, "access").map((k) => accs.find((x) => x.kind === k && !x.disabled)).find(Boolean);
      if (acc) {
        f.access = acc.kind;
        f.model = startModel(acc);
      }
      const model = given(p, "model");
      if (model !== undefined) f.model = model;
      const mode = given(p, "mode");
      if (mode) f.mode = modeOf({ mode });
      f.description = given(p, "description") ?? "";
      const name = given(p, "name");
      if (name) {
        f.name = name;
        f.named = true;
      } else f.name = autoName(f, hs);
    }
    setForm(f);
  };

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
    // Never a policy: without one the service gives a new Copy agent's key its
    // two lines, and an empty one would leave the key open.
    if (f.noBox) out.box = "none";
    else if (edit?.box) out.box = "";
    if (f.model.trim()) out.model = f.model.trim();
    // On an edit an empty description is sent, so it clears a stored one;
    // a new agent sends one only when given.
    const description = f.description.trim();
    if (description || editing) out.description = description;
    // An agent saved before keys were pasted in Settings keeps the variable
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
    if (!form || busy || readingPkg || roleBusy) return;
    if (!form.name.trim()) {
      setError("Give the agent a name.");
      return;
    }
    const left = descriptionLeft(form.description);
    if (left < 0) {
      setError(`The description is ${leftWords(left)}.`);
      return;
    }
    // A form that closed over them would read as if they held.
    if (edit?.key_id && drafts?.has(edit.key_id)) {
      setError("The lines of its key are not saved. Save or reset them first.");
      return;
    }
    setBusy(true);
    setError(null);
    let saved: SavedAgent | null = null;
    try {
      saved = await (editing ? updateAgent(editing, fields(form)) : createAgent(pkg ? fromPackageBody(pkg, fields(form)) : fields(form)));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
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

  // While a save is in flight nothing closes: its answer would land on
  // whatever came next.
  return (
    <Dialog
      title={editing ? `Edit ${edit?.name}` : "New agent"}
      label={editing ? "Edit agent" : "New agent"}
      className="agents-dialog"
      onClose={cancel}
      busy={busy || roleBusy}
    >
        {loadError && <Notice kind="error">{loadError}</Notice>}
        {!form && !loadError && <Loading />}
        {!form && loadError && <DialogActions />}
        {form && (
          <form className="agent-form" onSubmit={save}>
            {/* While a save is in flight nothing in the form changes: the
                answer closes the form with what was sent. */}
            <fieldset className="ad-set" disabled={busy || roleBusy}>
              {edit && <MadeFrom agent={edit} />}
              {!editing && loadPackages && readPackage && (
                <PackagePicker
                  load={loadPackages}
                  read={readPackage}
                  picked={pkg}
                  onPick={fillFrom}
                  onReading={setReadingPkg}
                  disabled={busy || roleBusy}
                />
              )}
              {!editing && (
                <div className="ad-role nd-field">
                  <div className="ad-role-row">
                    <FieldLabel name="Role file" optional />
                    <Button kind="secondary" small disabled={busy || readingPkg || roleBusy} onClick={() => roleInput.current?.click()}>
                      Choose Markdown…
                    </Button>
                  </div>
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
                  {roleBusy && <span className="nd-note">Reading…</span>}
                  {roleError && <Notice kind="error" role="alert">{roleError}</Notice>}
                </div>
              )}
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
              <label>
                <FieldLabel name="Description" optional />
                {/* Several lines: a package's role is a first line, a blank
                    line, then more. The service's limit is in bytes, which
                    maxLength cannot count, so the box says what is left. */}
                <textarea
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
              </label>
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
                  <Switch name="box" label="Runs with no box" on={form.noBox} onChange={(v) => update({ noBox: v })} />
                  <span className="nd-note">With no box, its commands can write outside your folder.</span>
                </div>
              )}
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
                <FieldLabel name="Harness" />
                <Seg
                  label="Harness"
                  dataKey="harness"
                  value={form.harness}
                  options={hs
                    .filter((h) => holdsModel(h) && (!h.disabled || h.name === form.harness))
                    .map((h) => ({
                      value: h.name,
                      label: harnessName(h.name, h.label),
                      disabled: !usable(h),
                      title: !h.found ? `Not installed where ${PRODUCT} runs` : undefined,
                    }))}
                  onChange={(v) => update({ harness: v })}
                />
                {harness && !harness.found && <Status state="needs" reason={`Not installed where ${PRODUCT} runs`} />}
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
              {usesOwnLogin(access) && form.harness && (
                <OwnSignInCard
                  harness={form.harness}
                  name={hName}
                  machines={machines}
                />
              )}
              {secrets && openRouter && <KeyCard vendor="openrouter" secrets={secrets} onOpen={onOpenModels} />}
              {secrets && apiKey && access?.key_name && (
                <KeyCard vendor={access.key_name} label={access.label} secrets={secrets} onOpen={onOpenModels} />
              )}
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
                {loadModels && access?.any_model && (
                  <span
                    className="nd-note ad-models"
                    data-source={listed?.source ?? ""}
                    title={listed ? `From ${sourceText(listed.source, hName, apiKey ? access?.key_name : undefined)}` : undefined}
                  >
                    {modelsBusy
                      ? "Loading…"
                      : modelsError
                        ? modelsError
                        : listed && listed.models.length === 0 && listed.source !== "fixed"
                          ? openRouter
                            ? listed.error || OPENROUTER_EMPTY
                            : access.kind !== "api" && access.key_name
                              ? `No list of ${hName}'s models yet. Type a model id above.`
                              : // The note below says an empty model is the tool's default.
                                `No list of ${hName}'s models yet.`
                          : listed?.error
                            ? listed.error
                            : openRouter && listed
                              ? listed.fetched_at
                                ? `${listed.models.length} ${listed.models.length === 1 ? "model" : "models"} · updated ${when(listed.fetched_at)}`
                                : `${listed.models.length} ${listed.models.length === 1 ? "model" : "models"}`
                              : listed?.fetched_at
                                ? `List updated ${when(listed.fetched_at)}`
                                : ""}{" "}
                    {listed && listed.source !== "fixed" && (
                      <Button kind="secondary" small className="ad-models-refresh" onClick={() => readModels(true)} disabled={modelsBusy}>
                        Refresh
                      </Button>
                    )}
                  </span>
                )}
              </label>
              {stale && !busy && (
                <Notice kind="warn" className="ad-stale" role="status">
                  Changed elsewhere since you opened it. Saving writes what this form holds.
                </Notice>
              )}
              {keys && <AgentKey api={keys} keyId={edit?.key_id} drafts={drafts} />}
              {error && <Notice kind="error">{error}</Notice>}
              <DialogActions>
                <Button kind="primary" type="submit" className="ad-save" disabled={busy || readingPkg || roleBusy || !form.harness || !form.access}>
                  {busy ? "Saving…" : editing ? "Save" : "Create agent"}
                </Button>
              </DialogActions>
            </fieldset>
          </form>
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

// The sign-in or the key an agent uses, as one row: its name, and what is
// wrong with it when something is.
const SignInRow: React.FC<{ name: string; state?: StatusState; reason?: string; line?: string; action?: React.ReactNode; harness: string }> = ({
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
  const [state, reason, line]: [StatusState?, string?, string?] =
    own.yes.length > 0
      ? []
      : own.no.length > 0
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
  return <SignInRow harness={harness} name={`${name}'s sign-in`} state={state} reason={reason} line={line ?? (own.yes.length > 0 ? `On ${on(own.yes)}` : reason)} />;
};

// KeyCard is the key an agent on a key uses, with a link to Models, where it
// is set. The value is never typed here. label is the access's own name for a
// kind this file does not know by vendor (a custom provider, whose label is
// its own).
const KeyCard: React.FC<{ vendor: string; label?: string; secrets: SecretStatus[]; onOpen?: () => void }> = ({
  vendor,
  label,
  secrets,
  onOpen,
}) => {
  const name = MODEL_KEYS[vendor]?.label ?? label ?? `${vendor} API key`;
  const st = secrets.find((x) => x.name === modelSecret(vendor));
  const reason = !st?.set ? "Not set" : st.unusable ? "It cannot be used. Set it again." : undefined;
  return (
    <SignInRow
      harness={vendor}
      name={name}
      state={!st?.set ? "needs" : st.unusable ? "refused" : undefined}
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
