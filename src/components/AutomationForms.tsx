import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { policyParts } from '../data/apiKeys';
import { AutomationInputs, AutomationPlan, AutomationsApi, AutomationSource, AutomationView, givenInputs, inputsOfFile, inputValues, Starts, valueText } from '../data/automations';
import { newKey } from '../data/jobs';
import { AutomationSteps } from './AutomationSteps';
import { Button, FieldLabel, Select, Switch } from './Controls';
import { Dialog, DialogActions, DialogBody } from './Dialog';
import { Loading, Notice } from './Notice';
import { ReadError, useRead } from './SecretField';

// The two forms of the Automations page: Run, with a field for each input, and
// New automation, which shows the service's dry run before it adds anything. A
// refusal shows once, on screen: by the field it is about, or by the buttons.

export type Typed = Record<string, string | boolean>;

// The words of a refusal, and the field the service says they are about.
interface Refused {
  field: string;
  words: string;
}
// A refusal's words start with its field: "steps[0].uses: names no tool here".
const refusedOf = (words: string, field?: string): Refused => ({ field: field || (/^([a-z_]+(?:[.[][^\s:]*)?): /.exec(words)?.[1] ?? ''), words });

// What of a form is on screen now, for a refusal to stand by.
interface Drawn {
  // The inputs that have a field, and what the service calls their values.
  inputs: AutomationInputs | undefined;
  values: 'with' | 'inputs';
  from?: boolean;
  file?: boolean;
  lines?: boolean;
}
const BY_BUTTONS = 'buttons';
// The one place a refusal shows. It names a field only when that is drawn, so
// every other refusal is by the buttons, which never scroll away.
function placeOf(r: Refused, drawn: Drawn): string {
  const head = /^[a-z_]*/.exec(r.field)![0];
  if (head === drawn.values) {
    // The words name the input first: "with: session is required".
    const name = r.field.split('.')[1] ?? /^[a-z]+: (\S+)/.exec(r.words)?.[1];
    return name !== undefined && drawn.inputs?.properties && Object.hasOwn(drawn.inputs.properties, name) ? `input-${name}` : BY_BUTTONS;
  }
  if (head === 'from') return drawn.from ? 'from' : BY_BUTTONS;
  if (head === 'lines') return drawn.lines ? 'lines' : BY_BUTTONS;
  // Any other field is a part of the file.
  return head && drawn.file ? 'file' : BY_BUTTONS;
}

// A refusal, scrolled to where it shows.
const Why: React.FC<{ children: string }> = ({ children }) => {
  const id = useId();
  useEffect(() => {
    // Chrome answers a promise, which an effect must not return.
    void document.getElementById(id)?.scrollIntoView?.({ block: 'nearest' });
  }, [id, children]);
  return (
    <Notice kind="error" role="alert" id={id}>
      {children}
    </Notice>
  );
};
// The refusal, for the one place that is its own.
type WhyAt = (place: string) => React.ReactNode;
const whyAt = (r: Refused | null, drawn: Drawn): WhyAt => {
  const at = r && placeOf(r, drawn);
  return (place) => at === place && <Why>{r!.words}</Why>;
};

// One field per input. One left empty takes its value from given, which its
// placeholder shows, and is marked optional where it may be empty. A choice
// picked for one that nothing else fills in can be left out again.
export const InputFields: React.FC<{
  inputs: AutomationInputs | undefined;
  given: Record<string, unknown>;
  typed: Typed;
  onType: (typed: Typed) => void;
  why?: WhyAt;
  disabled?: boolean;
}> = ({ inputs, given, typed, onType, why, disabled }) => (
  <>
    {Object.entries(inputs?.properties ?? {}).map(([name, p]) => {
      const has = given[name] ?? p.default;
      const now = typed[name];
      const text = typeof now === 'string' ? now : '';
      const set = (v: string | boolean) => onType({ ...typed, [name]: v });
      const hint = has === undefined ? (p.description ?? '') : valueText(has);
      const field = { name: `input-${name}`, 'aria-label': name, 'aria-description': p.description, placeholder: hint, value: text, disabled, spellCheck: false };
      const wide = p.type === 'object' || p.type === 'array';
      const optional = has !== undefined || !inputs?.required?.includes(name);
      const leaveOut = text && optional && has === undefined ? [{ value: '', label: '(not given)' }] : [];
      return (
        <div key={name} className="nd-field">
          {p.type !== 'boolean' && <FieldLabel name={name} help={p.description} optional={optional} />}
          {p.type === 'boolean' ? (
            <Switch name={field.name} label={name} title={p.description} on={typeof now === 'boolean' ? now : has === true} onChange={set} disabled={disabled} />
          ) : p.enum?.length ? (
            <Select name={field.name} label={name} help={p.description} value={text} placeholder={hint || 'Pick one'} options={[...leaveOut, ...p.enum.map((v) => ({ value: v, label: v }))]} onChange={set} disabled={disabled} />
          ) : wide ? (
            <textarea rows={3} {...field} placeholder={hint || 'As JSON'} onChange={(e) => set(e.target.value)} />
          ) : (
            <input type="text" autoComplete="off" {...field} onChange={(e) => set(e.target.value)} />
          )}
          {why?.(`input-${name}`)}
        </div>
      );
    })}
  </>
);

// Whether the dialog is still open, for an answer that comes late.
function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}

export const RunDialog: React.FC<{
  api: AutomationsApi;
  name: string;
  title: string;
  onStarted: (run: string) => void;
  onClose: () => void;
}> = ({ api, name, title, onStarted, onClose }) => {
  const read = useCallback(() => api.one(name), [api, name]);
  const { value: view, error, reload } = useRead(read);
  const [typed, setTyped] = useState<Typed>({});
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Refused | null>(null);
  const alive = useAlive();
  // The same for one set of values, so a press sent again starts one run.
  const key = useRef('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !view) return;
    setBusy(true);
    setRefused(null);
    key.current ||= newKey('run');
    try {
      const run = await api.start(name, inputValues(view.package.inputs, typed, givenInputs(view)), key.current);
      if (alive.current) onStarted(run);
    } catch (err) {
      if (!alive.current) return;
      setRefused(refusedOf((err as Error).message));
      setBusy(false);
    }
  };
  const why = whyAt(refused, { inputs: view?.package.inputs, values: 'inputs' });
  return (
    <Dialog title={`Run ${title}`} onClose={onClose} busy={busy} onSubmit={submit} className="agent-form auto-run">
      <DialogBody>
        <ReadError error={error} onAgain={reload} />
        {!view && !error && <Loading />}
        {view && (
          <InputFields
            inputs={view.package.inputs}
            given={givenInputs(view)}
            typed={typed}
            onType={(t) => {
              key.current = '';
              setTyped(t);
            }}
            why={why}
            disabled={busy}
          />
        )}
        <span className="nd-note">Its steps act with the key this cockpit is signed in with.</span>
      </DialogBody>
      <div className="nd-foot">
        {why(BY_BUTTONS)}
        <DialogActions>
          <Button kind="primary" type="submit" className="auto-run-go" disabled={busy || !view}>
            {busy ? 'Starting…' : 'Run'}
          </Button>
        </DialogActions>
      </div>
    </Dialog>
  );
};

const FILE = 'file';

// Whose the one to add will be, with which key its runs act, and who hears. What
// starts it is not known when the key may not read the package: then only what
// holds for every automation.
const runsWords = (on: Starts | null | undefined): string[] => {
  const own = !!(on?.schedule || on?.event);
  const acts = own ? ` A run that starts by itself acts with your key${on?.call ? ', and one that is called with the key of who calls it' : ''}.` : ' A run acts with the key of who calls it.';
  return [
    `It belongs to your key and ends with it.${on ? acts : ''}`,
    `No session hears the result${on && !on.call ? '' : ", unless an agent calls it: then that agent's session does"}. Read it on this page, under the run.`,
  ];
};

export const NewAutomationDialog: React.FC<{
  api: AutomationsApi;
  // The package it opens on. Absent: a file.
  pkg?: string;
  // What an automation is called here, by its name.
  titleOf: (automation: string) => string;
  agentOf?: (agent: string) => string;
  onAdded: (a: AutomationView) => void;
  onClose: () => void;
}> = ({ api, pkg, titleOf, agentOf, onAdded, onClose }) => {
  // Without the packages a file can still be pasted.
  const readPackages = useCallback(() => api.packages().catch(() => []), [api]);
  const { value: packages } = useRead(readPackages);
  // A package's name, or FILE.
  const [from, setFrom] = useState(pkg ?? FILE);
  const [text, setText] = useState('');
  // The inputs last read, and of what: those of another source are not shown.
  const [had, setHad] = useState<{ from: string; inputs?: AutomationInputs }>({ from: FILE });
  const inputs = had.from === from ? had.inputs : undefined;
  const reading = from !== FILE && had.from !== from;
  const [typed, setTyped] = useState<Typed>({});
  const [plan, setPlan] = useState<AutomationPlan | null>(null);
  // The plan that has been put on screen: only that one can be added.
  const [seen, setSeen] = useState<AutomationPlan | null>(null);
  const adds = !!plan?.valid && seen === plan;
  const [refused, setRefused] = useState<Refused | null>(null);
  const [busy, setBusy] = useState<'check' | 'add' | null>(null);
  const alive = useAlive();
  const ready = !busy && !!packages && !reading && (from !== FILE || !!text.trim());
  // What is written here now is not what was checked.
  const changed = () => {
    setPlan(null);
    setRefused(null);
  };
  // The fields follow what is picked or pasted, before any check: a file whose
  // inputs were known only from the check would be refused once for each value
  // nobody had been asked for.
  useEffect(() => {
    let live = true;
    (from === FILE ? inputsOfFile(text) : api.packageInputs(from)).then(
      (i) => live && setHad({ from, inputs: i }),
      (e: Error) => {
        if (!live) return;
        setHad({ from });
        setRefused({ field: 'from', words: e.message });
      },
    );
    return () => {
      live = false;
    };
  }, [api, from, text]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(adds ? 'add' : 'check');
    setRefused(null);
    const values = inputValues(inputs, typed);
    const what: AutomationSource = { ...(from === FILE ? { file: text } : { from: { package: from } }), ...(Object.keys(values).length ? { with: values } : {}) };
    try {
      if (adds) {
        const made = await api.add(what);
        if (alive.current) onAdded(made);
        return;
      }
      const now = await api.check(what);
      if (!alive.current) return;
      setPlan(now);
      if (!now.valid) setRefused({ field: now.field ?? '', words: now.error ?? 'It cannot be added.' });
    } catch (err) {
      if (alive.current) setRefused(refusedOf((err as Error).message));
    }
    if (alive.current) setBusy(null);
  };

  const missing = [...(plan?.agents ?? []).map((n) => ({ ...n, what: 'agent' })), ...(plan?.integrations ?? []).map((n) => ({ ...n, what: 'integration' }))].filter((n) => n.met !== true);
  const needWords = (met: boolean | undefined) => missing.filter((n) => n.met === met).map((n) => `${n.what} ${n.name}`).join(', ');
  // One that can be added always shows, whatever it says. It is scrolled to before
  // the button says Add; one that cannot leaves the screen to its refusal.
  const needs = plan?.lines?.allow?.length ? policyParts(plan.lines).allow : '';
  const shown = plan && (plan.valid || plan.package?.steps?.length || needs);
  const planBox = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!plan?.valid || !planBox.current) return;
    planBox.current.scrollIntoView?.({ block: 'start' });
    setSeen(plan);
  }, [plan]);
  const drawn = { inputs, values: 'with' as const, from: !!packages?.length, file: !!packages && from === FILE, lines: !!needs };
  const why = whyAt(refused, drawn);
  return (
    <Dialog title="New automation" onClose={onClose} busy={busy === 'add'} onSubmit={submit} className="agent-form auto-new">
      <DialogBody>
        {packages === undefined && <Loading />}
        {drawn.from && (
          <div className="nd-field">
            <FieldLabel name="From" />
            <Select
              name="from"
              label="From"
              value={from}
              options={[{ value: FILE, label: 'A file' }, ...packages!.map((p) => ({ value: p.package, label: p.title || p.package, group: 'Packages' }))]}
              onChange={(v) => {
                setFrom(v);
                setTyped({});
                changed();
              }}
              disabled={!!busy}
            />
            {why('from')}
          </div>
        )}
        {drawn.file && (
          <div className="nd-field">
            <FieldLabel name="File" />
            <textarea
              name="file"
              rows={12}
              aria-label="File"
              placeholder="Paste the automation's file, as YAML or JSON"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                changed();
              }}
              spellCheck={false}
              disabled={!!busy}
            />
            {why('file')}
          </div>
        )}
        {reading && packages && <Loading />}
        <InputFields
          inputs={inputs}
          given={{}}
          typed={typed}
          onType={(t) => {
            setTyped(t);
            changed();
          }}
          why={why}
          disabled={!!busy}
        />
        {shown && (
          <div ref={planBox} className="nd-field auto-plan" role="status">
            {!!plan.package?.steps?.length && (
              <>
                <FieldLabel name="Its steps" />
                <AutomationSteps of={plan.package} given={givenInputs({ package: plan.package, with: inputValues(inputs, typed) })} titleOf={titleOf} agentOf={agentOf} />
              </>
            )}
            {needWords(false) && <Notice kind="warn">{`Not here: ${needWords(false)}. It can be added, and a step that needs one fails.`}</Notice>}
            {needWords(undefined) && <Notice kind="warn">{`Your key may not see whether these are here: ${needWords(undefined)}.`}</Notice>}
            {needs && (
              <>
                <FieldLabel name="Your key must allow" />
                <span className="nd-note auto-needs">{needs}</span>
              </>
            )}
            {why('lines')}
            {plan.valid && (
              <>
                <FieldLabel name="Its runs" />
                {runsWords(plan.package?.on).map((w) => (
                  <span key={w} className="nd-note">
                    {w}
                  </span>
                ))}
              </>
            )}
          </div>
        )}
      </DialogBody>
      <div className="nd-foot">
        {why(BY_BUTTONS)}
        <DialogActions>
          <Button kind="primary" type="submit" className="auto-new-go" disabled={!ready}>
            {busy === 'add' ? 'Adding…' : busy === 'check' ? 'Checking…' : adds ? 'Add' : 'Check'}
          </Button>
        </DialogActions>
      </div>
    </Dialog>
  );
};
