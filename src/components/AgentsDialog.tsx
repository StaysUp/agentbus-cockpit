import React, { useEffect, useId, useRef, useState } from "react";
import { Button, Combo, FieldLabel, Seg, Select } from "./Controls";
import { Dialog, DialogActions } from "./Dialog";
import { Loading, Notice } from "./Notice";
import { accessLabel, harnessName, MODE_NOTE, PRODUCT } from "../words";
import { agentMode, DEFAULT_AGENT_MODE } from "../data/agentMode";
import { AccessOption, AgentFields, Harness, ModelList, RunnerInfo, SavedAgent, WorkspaceMode } from "../types";
import { CardHead } from "./ConnectStep";
import { AgentLogo, DownIcon } from "./Icons";
import { APIKey, KeysApi, OpenRouterKey, vendorKeys } from "./OpenRouterKey";
import { ineligibleWords, loginOf, notReported, usesOwnLogin } from "./SignInDot";

// Choose a coding tool and its access first. The name follows the tool
// and model until the person types one. Agent settings holds the model,
// description and workspace mode.

const workspaceModes = [
  { value: "direct", label: "Direct" },
  { value: "copy", label: "Copy" },
  { value: "sandbox", label: "Sandbox" },
];

interface AgentsDialogProps {
  loadHarnesses: () => Promise<Harness[]>;
  savedAgents?: SavedAgent[];
  createAgent: (f: AgentFields) => Promise<SavedAgent>;
  updateAgent: (id: string, f: AgentFields) => Promise<SavedAgent>;
  onClose: () => void;
  // The agent to edit; absent, the form makes a new one.
  edit?: SavedAgent;
  // Called after a save, so other screens can list the agents again.
  onChanged?: () => void;
  // The keys control keeps: the key row of an agent on OpenRouter or a
  // vendor's API key.
  subscriptions?: KeysApi;
  // The machines and what each reports of its CLIs' own sign-ins: an agent
  // on a plan uses its tool's own sign-in on the machine that runs the turn.
  machines?: RunnerInfo[];
  refreshMachines?: () => void;
  // The agent on edit was changed elsewhere since the form opened.
  stale?: boolean;
  // The models a harness's access can use now (GET /api/v0/harnesses/<h>/
  // models), offered beside the harness's own. Absent: only those.
  loadModels?: (harness: string, access: string, refresh?: boolean) => Promise<ModelList>;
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
  // Where it runs: Direct, Copy or Sandbox. Direct for a new agent.
  mode: WorkspaceMode;
}

// holdsModel is whether an agent can be made on a harness: some access
// reaches a model. One whose every access is kind none (the shell, which
// runs a command line) is no agent, and the form does not offer it.
const holdsModel = (h: Harness) => !(h.access?.length && h.access.every((x) => x.kind === "none"));
const usable = (h: Harness) =>
  holdsModel(h) && !h.disabled && (h.access ?? []).some((x) => !x.disabled);
const accessesOf = (h?: Harness): AccessOption[] => h?.access ?? [];
const firstAccess = (h?: Harness) => accessesOf(h).find((x) => !x.disabled);

const nameKey = (name: string) => name.trim().toLowerCase();
const duplicateNameMessage = (name: string) => `“${name.trim()}” is already in use. Choose a different name.`;

function autoName(label: string, model: string, takenNames: ReadonlySet<string>): string {
  const base = model ? `${label} · ${model}` : label;
  let name = base;
  for (let suffix = 2; takenNames.has(nameKey(name)); suffix++) {
    name = `${base} #${suffix}`;
  }
  return name;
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
  return {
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
  };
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
    // An agent saved before modes opens on Copy, as it always has.
    mode: agentMode(a) ?? "copy",
  };
}

// The vendor whose list-models call a key's list comes from, by the key's
// name in Settings.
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
  savedAgents,
  createAgent,
  updateAgent,
  onClose,
  edit,
  onChanged,
  subscriptions,
  machines,
  refreshMachines,
  stale,
  loadModels,
}) => {
  const [harnesses, setHarnesses] = useState<Harness[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The form, once the harnesses are known.
  const [form, setForm] = useState<FormState | null>(null);
  const editing = edit?.id ?? null;
  const nameInput = useRef<HTMLInputElement>(null);
  const nameErrorId = useId();
  const [enterCustomModel, setEnterCustomModel] = useState(false);
  const [settingsExpanded, setSettingsExpanded] = useState(!!edit);
  const settingsId = useId();
  const settingsLabelId = useId();
  const settingsSummaryId = useId();
  const accessLabelId = useId();
  const modelLabelId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<{ value: string; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    loadHarnesses().then(
      (hs) => {
        if (!active) return;
        setHarnesses(hs);
        setForm(edit ? formOf(edit) : freshForm(hs));
      },
      (err: Error) => active && setLoadError(err.message),
    );
    return () => {
      active = false;
    };
    // The form is made once, for the agent the dialog opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadHarnesses]);

  // The list of models for the form's harness and access, read when either
  // changes; a typed name is still taken, and none is the tool's default.
  const [models, setModels] = useState<ModelList | null>(null);
  const [modelsBusy, setModelsBusy] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const modelsFor = form ? `${form.harness} ${form.access}` : "";
  const readModels = (refresh: boolean) => {
    if (!loadModels || !form?.harness || !form.access) return () => undefined;
    let active = true;
    const [h, a] = [form.harness, form.access];
    setModelsBusy(true);
    setModelsError(null);
    loadModels(h, a, refresh)
      .then(
        (l) => active && setModels(l),
        (err: Error) => active && setModelsError(err.message),
      )
      .finally(() => active && setModelsBusy(false));
    return () => {
      active = false;
    };
  };
  useEffect(() => {
    setModels(null);
    return readModels(false);
    // The list follows the harness and access only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelsFor, loadModels]);

  const hs = harnesses ?? [];
  const harness = form ? hs.find((h) => h.name === form.harness) : undefined;
  // Its name on screen: the service's label, else the product name.
  const hName = form ? harnessName(form.harness, harness?.label) : "";
  const takenNames = new Set(savedAgents?.filter((a) => a.id !== editing).map((a) => nameKey(a.name)));
  const name = form ? (form.named ? form.name : autoName(hName, form.model, takenNames)) : "";
  const nameErrorText = nameError?.value === name ? nameError.message : undefined;
  useEffect(() => {
    if (nameErrorText && !busy) nameInput.current?.focus();
  }, [nameError, nameErrorText, busy]);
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
        // A model typed for OpenRouter stays when only the harness changes.
        const keep =
          acc?.any_model && cur.access === f.access && f.model !== "";
        if (acc && !keep && !acc.models.includes(f.model))
          f.model = startModel(acc);
      }
      return f;
    });

  const fields = (f: FormState): AgentFields => {
    const out: AgentFields = {
      name: name.trim(),
      harness: f.harness,
      access: f.access,
      mode: f.mode,
    };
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

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || busy) return;
    setError(null);
    const key = nameKey(name);
    if (!key || takenNames.has(key)) {
      setNameError({ value: name, message: key ? duplicateNameMessage(name) : "Enter an agent name." });
      return;
    }
    setBusy(true);
    setNameError(null);
    let saved = false;
    try {
      if (editing) await updateAgent(editing, fields(form));
      else await createAgent(fields(form));
      saved = true;
    } catch (err) {
      const message = (err as Error).message;
      // Another client can take the name between reading the list and saving.
      if (/^an agent named ".*" already exists$/.test(message)) {
        setNameError({ value: name, message: duplicateNameMessage(name) });
      } else {
        setError(message);
      }
    } finally {
      setBusy(false);
    }
    if (saved) {
      onChanged?.();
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
  const useModelSearch = !!access?.any_model && access.kind !== "subscription";
  const allowCustomModel = !!access?.any_model && !useModelSearch;
  const customOption = "\0custom-model";
  const modelSummary = form?.model ? modelLabels[form.model] || form.model : "Default";
  const modeSummary = workspaceModes.find((mode) => mode.value === form?.mode)?.label;
  const modelOptions = [
    { value: "", label: "Default" },
    ...offered.filter(Boolean).map((value) => ({
      value,
      label: modelLabels[value] ?? value,
      hint: modelLabels[value] && modelLabels[value] !== value ? value : undefined,
    })),
    ...(form?.model && !offered.includes(form.model) ? [{ value: form.model, label: form.model }] : []),
    ...(allowCustomModel ? [{ value: customOption, label: "Custom model ID…" }] : []),
  ];
  // A key set in Settings that the access uses: the vendor's (access "api")
  // or a provider's, such as xAI's (access "xai"). The service names it.
  const apiKey = form?.access === "api" || (!openRouter && !!access?.key_name);
  const ownLogin = usesOwnLogin(access);
  const harnessMissing = (h: Harness) => !h.found && !machines?.some((machine) =>
    machine.online && machine.role !== "connector" && machine.harnesses?.some((tool) => tool.name === h.name && tool.found),
  );

  // While a save is in flight nothing closes: its answer would land on
  // whatever came next.
  return (
    <Dialog
      title={editing ? `Edit ${edit?.name}` : "New agent"}
      label={editing ? "Edit agent" : "New agent"}
      className="agents-dialog ad-setup-dialog"
      onClose={onClose}
      busy={busy}
    >
        {loadError && <Notice kind="error">{loadError}</Notice>}
        {!form && !loadError && <Loading />}
        {!form && loadError && <DialogActions />}
        {form && (
          <form className="agent-form" onSubmit={save}>
            {/* While a save is in flight nothing in the form changes: the
                answer closes the form with what was sent. */}
            <fieldset className="ad-set" disabled={busy}>
              <div className="nd-field ad-tool">
                <FieldLabel name="Coding tool" />
                <Seg
                  label="Coding tool"
                  dataKey="harness"
                  value={form.harness}
                  options={hs
                    .filter((h) => holdsModel(h) && (!h.disabled || h.name === form.harness))
                    .map((h) => ({
                      value: h.name,
                      label: <><AgentLogo harness={h.name} />{harnessName(h.name, h.label)}</>,
                      disabled: !usable(h),
                      title: harnessMissing(h) ? `Not installed where ${PRODUCT} runs` : undefined,
                    }))}
                  onChange={(v) => {
                    setEnterCustomModel(false);
                    update({ harness: v });
                  }}
                />
                {harness && harnessMissing(harness) && (
                  <span className="nd-note">Not installed where {PRODUCT} runs.</span>
                )}
              </div>
              <div className="nd-field ad-group ad-access" role="group" aria-labelledby={accessLabelId}>
                <FieldLabel name="Model access" id={accessLabelId} />
                <Select
                  label="Model access"
                  name="access"
                  value={form.access}
                  disabled={busy}
                  options={accessesOf(harness)
                    .filter((x) => !x.disabled || x.kind === form.access)
                    .map((x) => ({
                      value: x.kind,
                      label: x.kind === "subscription" ? x.label || accessLabel(x.kind) : accessLabel(x.kind, x.label),
                      disabled: !!x.disabled,
                    }))}
                  onChange={(v) => {
                    setEnterCustomModel(false);
                    update({ access: v });
                  }}
                />
                {(openRouter || apiKey) && (
                  <span className="nd-note">
                    {openRouter
                      ? `${PRODUCT} adds your OpenRouter key to each call.`
                      : `${PRODUCT} adds your ${vendorKeys[access?.key_name ?? ""]?.label ?? access?.label ?? "API key"} to each call.`}
                  </span>
                )}
                {ownLogin && !machines && (
                  <span className="nd-note">Uses {hName}'s own sign-in on the machine that runs the turn.</span>
                )}
                {form.harness && (ownLogin || form.harness === "agy") && (
                  <OwnSignInCard
                    key={form.harness}
                    harness={form.harness}
                    name={hName}
                    machines={machines}
                    refreshMachines={refreshMachines}
                    ownLogin={ownLogin}
                    keysOffered={accessesOf(harness).some((x) => x.kind !== "subscription" && !x.disabled)}
                  />
                )}
                {subscriptions && openRouter && <OpenRouterKey api={subscriptions} />}
                {subscriptions && apiKey && access?.key_name && (
                  <APIKey key={access.key_name} api={subscriptions} name={access.key_name} onChange={() => readModels(true)} />
                )}
              </div>
              <div className="ad-name">
                <label>
                  <FieldLabel name="Name" />
                  <input
                    ref={nameInput}
                    name="name"
                    type="text"
                    value={name}
                    className={nameErrorText ? "invalid" : undefined}
                    aria-invalid={nameErrorText ? true : undefined}
                    aria-describedby={nameErrorText ? nameErrorId : undefined}
                    onChange={(e) => {
                      setNameError(null);
                      update({ name: e.target.value, named: true });
                    }}
                    placeholder="A short name"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                {nameErrorText && (
                  <div id={nameErrorId}><Notice kind="error" role="alert">{nameErrorText}</Notice></div>
                )}
              </div>
              <div className="ad-settings">
                <button
                  type="button"
                  className="ad-settings-toggle"
                  aria-expanded={settingsExpanded}
                  aria-controls={settingsId}
                  aria-labelledby={settingsLabelId}
                  aria-describedby={settingsExpanded ? undefined : settingsSummaryId}
                  onClick={() => setSettingsExpanded(!settingsExpanded)}
                >
                  <DownIcon />
                  <span id={settingsLabelId}>Agent settings</span>
                  {!settingsExpanded && (
                    <span className="ad-settings-summary" id={settingsSummaryId}>
                      <span>
                        <span className="ad-summary-label">Model</span>{" "}
                        <strong title={modelSummary}>{modelSummary}</strong>
                      </span>
                      <span>
                        <span className="ad-summary-label">Workspace mode</span>{" "}
                        <strong title={MODE_NOTE[form.mode]}>{modeSummary}</strong>
                      </span>
                    </span>
                  )}
                </button>
                <div className="ad-settings-fields" id={settingsId} hidden={!settingsExpanded}>
                  <div className="nd-field ad-settings-group" role="group" aria-labelledby={modelLabelId}>
                    <label>
                      <FieldLabel name="Model" id={modelLabelId} optional />
                      {useModelSearch ? (
                        <Combo
                          name="model"
                          label="Model"
                          disabled={!settingsExpanded || busy}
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
                        />
                      ) : (
                        <Select
                          name="model"
                          label="Model"
                          disabled={!settingsExpanded || busy}
                          value={enterCustomModel ? customOption : form.model}
                          onChange={(v) => {
                            setEnterCustomModel(v === customOption);
                            if (v !== customOption) update({ model: v });
                          }}
                          options={modelOptions}
                        />
                      )}
                    </label>
                    {enterCustomModel && allowCustomModel && (
                      <label>
                        <FieldLabel name="Custom model ID" />
                        <input name="custom_model" value={form.model} onChange={(e) => update({ model: e.target.value })}
                          spellCheck={false} autoComplete="off" autoFocus />
                      </label>
                    )}
                    {loadModels && access?.any_model && (modelsBusy || modelsError || listed) && (
                      <div className="ad-models" data-source={listed?.source ?? ""}>
                        <span role="status" title={listed ? `From ${sourceText(listed.source, hName, apiKey ? access?.key_name : undefined)}` : undefined}>
                          {modelsBusy
                            ? "Loading…"
                            : modelsError
                              ? modelsError
                              : listed && listed.models.length === 0 && listed.source !== "fixed"
                                ? useModelSearch
                                  ? `No list of ${hName}'s models yet. Type a model id above.`
                                  : `No list of ${hName}'s models yet.`
                                : listed?.error
                                  ? listed.error
                                  : listed
                                    ? `${listed.models.length} ${listed.models.length === 1 ? "model" : "models"}${listed.fetched_at ? ` · updated ${when(listed.fetched_at)}` : ""}`
                                  : ""}
                        </span>
                        {listed && listed.source !== "fixed" && (
                          <Button kind="link" className="ad-models-refresh" onClick={() => readModels(true)} disabled={modelsBusy}>
                            Refresh
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="nd-field ad-settings-group">
                    <label>
                      <FieldLabel name="Description" optional />
                      <input
                        name="description"
                        type="text"
                        value={form.description}
                        onChange={(e) => update({ description: e.target.value })}
                        maxLength={500}
                        placeholder="What it is for, in a few words"
                        autoComplete="off"
                      />
                    </label>
                  </div>
                  <div className="nd-field ad-settings-group">
                    <FieldLabel name="Workspace mode" />
                    <Seg
                      label="Workspace mode"
                      dataKey="mode"
                      value={form.mode}
                      options={workspaceModes}
                      onChange={(v) => update({ mode: v as WorkspaceMode })}
                    />
                    <span className="nd-note">{MODE_NOTE[form.mode]}</span>
                  </div>
                </div>
              </div>
              {stale && !busy && (
                <Notice kind="warn" className="ad-stale" role="status">
                  Changed elsewhere since you opened it. Saving writes what this form holds.
                </Notice>
              )}
              {error && <Notice kind="error">{error}</Notice>}
              <DialogActions>
                <Button kind="primary" type="submit" className="ad-save" disabled={busy || !form.harness || !form.access}>
                  {busy ? "Saving…" : editing ? "Save" : "Create agent"}
                </Button>
              </DialogActions>
            </fieldset>
          </form>
        )}
    </Dialog>
  );
};

const loginCommands = new Map([
  ["claude", "claude auth login"],
  ["codex", "codex login"],
  ["agy", "agy"],
]);
const machineNames = new Intl.ListFormat("en", { type: "disjunction" });
const antigravityInstall = "https://antigravity.google/docs/getting-started/?tab=cli#download-and-install";

function runnerSignIn(machine: RunnerInfo, harness: string) {
  if (!machine.online) return "machine offline";
  const report = machine.harnesses?.find((tool) => tool.name === harness);
  if (notReported(machine, report)) return "checking";
  if (!report) return "can't check";
  if (!report.found) return report.reason === "not_installed" ? "not installed" : "can't check";
  switch (loginOf(report)) {
    case "yes": return "signed in";
    case "no": return "not signed in";
    case "ineligible": return "ineligible";
    default: return "can't check";
  }
}

const SignInCommand: React.FC<{ command: string; machines: string[] }> = ({ command, machines }) => {
  const [copyState, setCopyState] = useState<"copied" | "failed">();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

  return (
    <div className="own-signin-guide">
      <span className="nd-note">Run this in a terminal on <strong>{machineNames.format(machines)}</strong>.</span>
      <div className="own-signin-command">
        <code>{command}</code>
        <Button kind="secondary" small onClick={copy} aria-live="polite">
          {copyState === "copied" ? "Copied" : "Copy command"}
        </Button>
      </div>
      {copyState === "failed" && (
        <span className="nd-note" role="status">Couldn’t copy the command. Select it to copy it manually.</span>
      )}
    </div>
  );
};

// Each machine reports its own setup. Another machine's sign-in can never
// stand in for the one that runs the turn.
const OwnSignInCard: React.FC<{
  harness: string;
  name: string;
  machines?: RunnerInfo[];
  refreshMachines?: () => void;
  ownLogin: boolean;
  keysOffered: boolean;
}> = ({ harness, name, machines, refreshMachines, ownLogin, keysOffered }) => {
  useEffect(() => {
    if (!refreshMachines) return;
    let lastRefresh = -Infinity;
    const checkOnReturn = () => {
      const now = performance.now();
      // A single return can dispatch both focus and visibilitychange.
      if (document.hidden || now - lastRefresh < 250) return;
      lastRefresh = now;
      refreshMachines();
    };
    window.addEventListener("focus", checkOnReturn);
    document.addEventListener("visibilitychange", checkOnReturn);
    return () => {
      window.removeEventListener("focus", checkOnReturn);
      document.removeEventListener("visibilitychange", checkOnReturn);
    };
  }, [refreshMachines]);

  if (!machines) return null;
  const rows = machines
    .filter((machine) => machine.role !== "connector")
    .map((machine) => ({ machine, state: runnerSignIn(machine, harness) }))
    .filter(({ state }) => ownLogin || state === "not installed");
  if (!ownLogin && rows.length === 0) return null;

  const single = rows.length === 1;
  const phase = rows[0]?.state === "checking" ? "checking"
    : rows[0]?.state === "signed in" ? "signed-in" : "not-signed-in";
  const signedOut = rows.filter(({ state }) => state === "not signed in").map(({ machine }) => machine.name);
  const ineligible = rows.filter(({ state }) => state === "ineligible").map(({ machine }) => machine.name);
  const offline = rows.filter(({ state }) => state === "machine offline").map(({ machine }) => machine.name);
  const command = loginCommands.get(harness);
  const keyAdvice = keysOffered ? ", or pick a key under Model access" : "";

  return (
    <div className="connect-step own-signin" role="group" aria-label={`${name} setup by machine`}
      data-harness={harness} data-phase={rows.length <= 1 ? phase : undefined}>
      {rows.length === 0 && <CardHead name={name} ok={false} state="can't check" />}
      {rows.map(({ machine, state }) => (
        <CardHead key={machine.id}
          name={single ? name : machine.name}
          state={state === "ineligible" ? ineligibleWords(harness) : state}
          ok={state === "signed in"}
          detail={single ? `on ${machine.name}` : undefined}>
          {state === "not installed" && harness === "agy" && (
            <a className="lnk" href={antigravityInstall} target="_blank" rel="noopener noreferrer">
              Install Antigravity CLI
            </a>
          )}
        </CardHead>
      ))}
      {signedOut.length > 0 && (command ? (
        <SignInCommand command={command} machines={signedOut} />
      ) : (
        <span className="nd-note">Sign in to {name} on {machineNames.format(signedOut)}{keyAdvice}.</span>
      ))}
      {ineligible.length > 0 && (
        <span className="nd-note">Sign in to {name} with an eligible account on {machineNames.format(ineligible)}{keyAdvice}.</span>
      )}
      {offline.length > 0 && offline.length === rows.length && (
        <span className="nd-note">Bring {machineNames.format(offline)} online{keyAdvice}.</span>
      )}
    </div>
  );
};
