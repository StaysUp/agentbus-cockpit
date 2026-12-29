import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CatalogPackage, madeFromOf } from '../data/packages';
import { AppDef, AppSummary, AppWorkflow } from '../types';
import type { FootProps } from './ColumnFoot';
import { Button, NewButton } from './Controls';
import { Dialog, DialogActions } from './Dialog';
import { AppIcon } from './Icons';
import { Facts, InfoPanel, LongText } from './InfoPanel';
import { Loading, Notice } from './Notice';
import { PageFrame } from './PageFrame';
import { Row, Rows } from './Row';
import { ReadError, useRead } from './SecretField';

// The Tools page of Library (/tools; the code calls a tool an app): every tool
// AgentBus serves to agents, one row each: those from a package, the built-in
// ones, an integration's and the person's own. One from a package shows the
// package's title and short line. A tool's description and its definition,
// written for agents, open in the right pane. "+ New" adds a custom one. There
// is no Remove here.

export interface AppsApi {
  // The apps as facts only (GET /api/v0/tools).
  listApps(): Promise<AppSummary[]>;
  // One app's full definition (GET /api/v0/tools/{name}).
  getApp(name: string): Promise<AppDef>;
  // Add a custom app (POST /api/v0/tools); rejects with the API's own words.
  addApp(def: AppDef): Promise<AppDef>;
  // The catalog, for the title and the short line of a tool from a package.
  listPackages?(): Promise<CatalogPackage[]>;
}

// A tool, and the package it was made from.
type Tool = AppSummary & { pkg?: CatalogPackage; version?: number };

// The list does not say which package a tool is from. Its own answer does, so
// that is read for each one named as a package: a person's own tool can have
// that name.
async function readTools(api: AppsApi): Promise<Tool[]> {
  const [apps, packages] = await Promise.all([api.listApps(), api.listPackages?.().catch(() => []) ?? []]);
  return Promise.all(
    apps.map(async (a) => {
      const pkg = packages.find((p) => p.kind === 'tool' && p.package === a.name);
      const from = pkg && madeFromOf(await api.getApp(a.name).catch(() => ({})));
      return from?.package === a.name ? { ...a, pkg, version: from.version } : a;
    }),
  );
}
const titleOf = (t: Tool) => t.pkg?.title ?? t.name;

// whereLabel is where an app's call runs, in the cockpit's own words. A call
// on a named runner shows that runner's name; every other case (the API side,
// the only one in 0.6) is the service itself, AgentBus.
export function whereLabel(where: string): string {
  const prefix = 'runner:';
  return where && where.startsWith(prefix) ? where.slice(prefix.length) : 'AgentBus';
}

// A new custom app starts from this: a reads app that calls an AgentBus route.
const SKELETON = `{
  "name": "verb_noun",
  "description": "What it does; its scope first, then what it does not.",
  "inputs": { "type": "object", "properties": {} },
  "run": { "kind": "api", "method": "GET", "path": "/api/v0/turns" }
}`;

export const AppsPage: React.FC<FootProps & { api: AppsApi }> = ({ api, ...foot }) => {
  const read = useCallback(() => readTools(api), [api]);
  const { value: apps, error, reload } = useRead(read);
  const [info, setInfo] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const shown = apps?.find((a) => a.name === info);

  const main = (
    <>
      <ReadError error={error} onAgain={reload} />
      {!apps && !error && <Loading />}
      {apps?.length === 0 && <p className="empty">No tools.</p>}
      {!!apps?.length && (
        <Rows label="Tools" columns={['Runs on']}>
          {apps.map((a) => (
            <Row
              key={a.name}
              data-app={a.name}
              icon={<AppIcon />}
              name={titleOf(a)}
              line={a.pkg?.summary}
              data={[whereLabel(a.where)]}
              on={info === a.name}
              onSelect={() => setInfo((x) => (x === a.name ? null : a.name))}
            />
          ))}
        </Rows>
      )}
    </>
  );

  return (
    <>
      <PageFrame
        {...foot}
        title="Tools"
        current="apps"
        action={<NewButton className="apps-add" label="New tool" onClick={() => setAdding(true)} />}
        main={main}
        side={
          shown && (
            <InfoPanel key={shown.name} title={titleOf(shown)} onClose={() => setInfo(null)}>
              <Facts
                of={[
                  ['Package', shown.pkg && [shown.pkg.package, Number.isFinite(shown.version) && `v${shown.version}`].filter(Boolean).join(' ')],
                  ['Runs on', whereLabel(shown.where)],
                ]}
              />
              <LongText text={shown.description} />
              <Definition name={shown.name} read={api.getApp} />
            </InfoPanel>
          )
        }
      />
      {adding && (
        <NewApp
          add={api.addApp}
          onAdded={(a) => {
            setAdding(false);
            setInfo(a.name);
            reload();
          }}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
};

// NewApp takes an app's definition as JSON. While it is sent nothing closes
// it or changes it, so an edit cannot be lost.
const NewApp: React.FC<{ add: AppsApi['addApp']; onAdded: (a: AppDef) => void; onClose: () => void }> = ({ add, onAdded, onClose }) => {
  const [text, setText] = useState(SKELETON);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    let def: AppDef;
    try {
      def = JSON.parse(text) as AppDef;
    } catch {
      setError('That is not valid JSON.');
      return;
    }
    setBusy(true);
    setError(null);
    add(def).then(
      (a) => alive.current && onAdded(a),
      (err: Error) => {
        if (!alive.current) return;
        setBusy(false);
        setError(err.message);
      },
    );
  };
  return (
    <Dialog title="New tool" onClose={onClose} busy={busy} onSubmit={submit} className="agent-form app-new">
      <textarea className="pg-text apps-text" aria-label="Tool definition" placeholder="What it takes and what it runs, as JSON" rows={14} spellCheck={false} disabled={busy} value={text} onChange={(e) => setText(e.target.value)} />
      {error && (
        <Notice kind="error" className="apps-add-err">
          {error}
        </Notice>
      )}
      <DialogActions>
        <Button kind="primary" type="submit" className="apps-add-go" disabled={busy}>
          {busy ? 'Adding…' : 'Add'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

// Steps shows an app's workflow as a readable sequence (B15): one row per step,
// the operation it calls and where each of its values comes from ($inputs, an
// earlier step's output, or the caller). This is the proof an app is data: a
// person can read exactly what it does, built-in or their own.
const Steps: React.FC<{ app: AppWorkflow }> = ({ app }) => {
  const steps = Array.isArray(app.steps) ? app.steps : [];
  const values = (m?: Record<string, unknown>) => (m && typeof m === 'object' ? Object.entries(m) : []);
  return (
    <ol className="apps-steps">
      {steps.map((s, i) => {
        const vals = [...values(s.requestBody), ...values(s.parameters)];
        return (
          <li key={s.stepId || i} className="apps-step">
            <code className="apps-op">{s.operationId}</code>
            {vals.length > 0 && (
              <dl className="apps-step-vals">
                {vals.map(([field, v]) => (
                  <div key={field}>
                    <dt>
                      <code>{field}</code>
                    </dt>
                    <dd>
                      <code className="apps-expr">{asText(v)}</code>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        );
      })}
    </ol>
  );
};

// asText shows a schema value the API did not force to a string. A property's
// type or description is free JSON (the registry's schema check does not pin
// them to strings), so a bare render could be an object — which React throws
// on, clearing the page. A string shows as itself; anything else as its JSON;
// null and undefined show nothing.
function asText(v: unknown): string | null {
  if (v == null) return null;
  return typeof v === 'string' ? v : JSON.stringify(v);
}

// Definition reads an app's full definition and shows it: what it runs, then
// its inputs.
const Definition: React.FC<{ name: string; read: AppsApi['getApp'] }> = ({ name, read }) => {
  const one = useCallback(() => read(name), [read, name]);
  const { value: def, error, reload } = useRead(one);
  if (!def) return error ? <ReadError error={error} onAgain={reload} /> : <Loading />;
  const rawProps = def.inputs?.properties;
  const props: Record<string, unknown> =
    rawProps && typeof rawProps === 'object' && !Array.isArray(rawProps) ? (rawProps as Record<string, unknown>) : {};
  const req = def.inputs?.required;
  const required = new Set(Array.isArray(req) ? req.filter((x): x is string => typeof x === 'string') : []);
  const names = Object.keys(props);
  return (
    <>
      <div className="sub-h">Runs</div>
      {def.run.kind === 'api' ? (
        <p className="apps-run">
          <span className="apps-run-m">{def.run.method}</span> <code className="apps-run-p">{def.run.path}</code>
        </p>
      ) : def.run.kind === 'app' ? (
        // The service's own word for several steps: never shown.
        def.run.app?.steps?.length ? <Steps app={def.run.app} /> : <p className="dim">None.</p>
      ) : (
        <p className="apps-run">{def.run.kind}</p>
      )}

      <div className="sub-h">Inputs</div>
      {names.length === 0 ? (
        <p className="dim">None.</p>
      ) : (
        <dl className="apps-inputs">
          {names.map((n) => {
            const p = (props[n] && typeof props[n] === 'object' ? props[n] : {}) as Record<string, unknown>;
            const type = asText(p.type);
            const desc = asText(p.description);
            return (
              <div key={n}>
                <dt>
                  <code>{n}</code>
                  {type && <span className="apps-in-t">{type}</span>}
                  {required.has(n) && <span className="apps-in-req">required</span>}
                </dt>
                {desc && <dd>{desc}</dd>}
              </div>
            );
          })}
        </dl>
      )}
    </>
  );
};
