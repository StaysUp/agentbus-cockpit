import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DataSource, SavedAgent, SecretSetter, SecretStatus } from '../types';
import { formatWhen } from '../utils/format';
import { ApiKeysApi } from '../data/apiKeys';
import { ApiKeysView, NewKeyDialog } from './ApiKeys';
import { CardHead } from './ConnectStep';
import { Button, SaveReset } from './Controls';
import { ConfirmDialog } from './Dialog';
import { Loading, Notice } from './Notice';
import { ColHead, PageFrame } from './PageFrame';
import { INTEGRATIONS_SIDE, IntegrationsView, useIntegrations } from './IntegrationsView';
import { PACKAGES_SIDE, PackagesApi, PackagesView } from './PackagesView';
import { follow } from '../page';
import { harnessName, KEPT, PRODUCT } from '../words';

// The Secrets page (/secrets): the secrets control keeps, such as each
// vendor's model API key (model/<vendor>) and the GitHub token
// (integration/github). AgentBus adds each to the calls that need it; no
// runner or agent holds it.
//
// A value is typed into a password field, sent once, and the field clears:
// the page never holds it after sending, and AgentBus never sends it back.
// Only whether it is set is shown, with when and by whom. Set and remove
// only.
//
// Beside them: the packages (PackagesView.tsx), the integrations
// (IntegrationsView.tsx) and AgentBus's own API keys (ApiKeys.tsx).

// What the page needs: the list (null: a service that keeps none), and the
// writes. A write the API refuses throws its words, with its status.
export interface SecretsApi {
  list: () => Promise<SecretStatus[] | null>;
  put: (name: string, value: string, version?: string) => Promise<SecretStatus>;
  remove: (name: string, version: string) => Promise<void>;
}

// One secret the page always lists, set or not: GET /api/v0/secrets
// returns only what is set.
interface Known {
  name: string;
  label: string;
  placeholder: string;
  // The one line under the row: what uses it.
  note: string;
}

// A vendor's model key, by the vendor (model/<vendor>): its label, and the
// harness whose agents on an API key use it.
export const MODEL_KEYS: Record<string, { label: string; placeholder: string; harness?: string }> = {
  anthropic: { label: 'Anthropic API key', placeholder: 'sk-ant-…', harness: 'claude' },
  openai: { label: 'OpenAI API key', placeholder: 'sk-…', harness: 'codex' },
  gemini: { label: 'Gemini API key', placeholder: 'AIza…', harness: 'agy' },
  openrouter: { label: 'OpenRouter key', placeholder: 'sk-or-…' },
  xai: { label: 'xAI API key', placeholder: 'xai-…', harness: 'opencode' },
};

// modelSecret is the secret a model key is kept as.
export const modelSecret = (vendor: string) => `model/${vendor}`;

const MODELS: Known[] = Object.entries(MODEL_KEYS).map(([v, k]) => ({
  name: modelSecret(v),
  label: k.label,
  placeholder: k.placeholder,
  note: k.harness ? `Used by ${harnessName(k.harness)} agents on an API key.` : 'Used by agents on OpenRouter.',
}));

// The views, in order. Packages and Integrations show on a service that has
// them, API keys on one whose keys hold lines.
type View = 'models' | 'packages' | 'integrations' | 'keys';
const VIEWS: [View, string][] = [
  ['models', 'Models'],
  ['packages', 'Packages'],
  ['integrations', 'Integrations'],
  ['keys', 'API keys'],
];
const viewOf = (hash: string): View => VIEWS.find(([v]) => hash === `#${v}`)?.[0] ?? 'models';
const hashOf = (v: View) => (v === 'models' ? '' : `#${v}`);

const SIDE = [
  `${PRODUCT} adds each secret to the calls that need it. No runner or agent holds it. ${KEPT.replace('It stays', 'Each one stays')}`,
  'A value is sent once and the field clears. Set it again to replace it.',
  "An agent on a plan needs no key here. It uses its tool's own sign-in, on the machine that runs the turn.",
];

const KEYS_SIDE = [
  `A program or a script calls ${PRODUCT} with an API key. Each agent has a key of its own, made with it, with no value to copy.`,
  'A key passes only what it and every key above it allow. With no allow it keeps everything above it; an empty allow keeps nothing. A forbid wins.',
  'Lines change in place. A change reaches each turn when it next starts.',
  'Revoke refuses a key and every key below it from their next use. Running turns finish: stop them yourself.',
];

// setterWords is who set a secret, in words: the key's name for a person,
// "an agent" for a Direct agent's turn, AgentBus for its own. A kind the
// cockpit does not know, or no setter, says nothing.
export function setterWords(by: SecretSetter | undefined): string {
  if (!by || typeof by !== 'object') return '';
  switch (by.kind) {
    case 'person':
      return by.key_name ? `by ${by.key_name}` : 'by an API key';
    case 'agent':
      return 'by an agent';
    case 'agentbus':
      return `by ${PRODUCT}`;
  }
  return '';
}

// The words under a set secret's name: since when, in the cockpit's one
// time format, and by whom.
function setDetail(s: SecretStatus): string | undefined {
  const when = formatWhen(s.set_at);
  const parts = [when ? `since ${when}` : '', setterWords(s.set_by)].filter(Boolean);
  return parts.length ? parts.join(', ') : undefined;
}

// A refusal's status, when the API gave one.
const statusOf = (e: unknown) => (e as { status?: number } | null)?.status;

interface RowProps {
  known: Known;
  // Its status in the list; absent: not set.
  status?: SecretStatus;
  api: SecretsApi;
  reading: boolean;
  // A write worked, or was refused as changed elsewhere (412): read the list
  // again.
  onWritten: () => void;
  onStale: () => void;
}

// SecretRow is one secret, laid out as a sign-in card (ConnectStep): its
// name, set or not, and its actions at the right; the field opens under it.
// A plain row, not a form.
const SecretRow: React.FC<RowProps> = ({ known, status, api, reading, onWritten, onStale }) => {
  const [draft, setDraft] = useState<{ value: string; version?: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const set = !!status?.set;
  const unusable = set && !!status?.unusable;
  const slug = known.name.replace('/', '-');

  // Another row can refresh the list mid-edit. Keep even an absent version
  // (Set) through Reset. Only a 412 asks us to retry from the new list.
  const empty = { value: '', version: set ? status?.version : undefined };
  const { value, version } = draft ?? empty;
  const edit = () => {
    setDraft(empty);
    setOpen(true);
  };
  const clear = () => setDraft({ value: '', version });

  const refused = (e: unknown) => {
    if (!alive.current) return;
    setError((e as Error).message);
    if (statusOf(e) === 412) {
      setDraft(null);
      onStale();
    }
  };

  // One send at a time. The field clears whatever the answer: a value is
  // typed once.
  const save = () => {
    const v = value.trim();
    if (!v || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    clear();
    api
      .put(known.name, v, version)
      .then(
        () => {
          if (!alive.current) return;
          setOpen(false);
          onWritten();
        },
        refused,
      )
      .finally(() => {
        busyRef.current = false;
        if (alive.current) setBusy(false);
      });
  };
  // A newer version needs a fresh confirmation. Show that refusal on the
  // row and close the dialog. Other errors stay in the dialog.
  const forget = async (confirmedVersion: string) => {
    try {
      await api.remove(known.name, confirmedVersion);
    } catch (e) {
      if (statusOf(e) !== 412) throw e;
      refused(e);
      return;
    }
    if (!alive.current) return;
    setError(null);
    onWritten();
  };
  const cancel = () => {
    setOpen(false);
    setDraft(null);
  };

  return (
    <div
      className={`connect-step key-row secret-row`}
      data-secret={known.name}
      data-phase={set && !unusable ? 'connected' : 'not-connected'}
    >
      <CardHead
        name={known.label}
        ok={set && !unusable}
        state={unusable ? 'set it again' : set ? 'set' : 'not set'}
        detail={set && !unusable && status ? setDetail(status) : undefined}
      >
        {open ? (
          <Button kind="secondary" small className="key-cancel" onClick={cancel} disabled={busy}>
            Cancel
          </Button>
        ) : set ? (
          <>
            <Button kind="secondary" small className="key-replace" onClick={edit} disabled={busy}>
              {unusable ? 'Set again' : 'Replace'}
            </Button>
            <Button kind="secondary" small className="key-remove" onClick={() => setRemoving(status?.version ?? '')} disabled={busy}>
              Remove
            </Button>
          </>
        ) : (
          <Button kind="secondary" small className="key-set" onClick={edit} disabled={busy}>
            Set
          </Button>
        )}
      </CardHead>
      {removing !== null && (
        <ConfirmDialog
          className="key-remove-ask"
          title={`Remove the ${known.label}?`}
          line="Agents that use it cannot run until it is set again."
          action="Remove"
          busyAction="Removing…"
          onConfirm={() => forget(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
      {open && (
        <div className="cs-input">
          <input
            type="password"
            name={slug}
            aria-label={known.label}
            placeholder={known.placeholder}
            value={value}
            onChange={(e) => setDraft({ value: e.target.value, version })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                save();
              }
            }}
            autoComplete="off"
            spellCheck={false}
            disabled={busy || (draft === null && reading)}
          />
          <SaveReset
            dirty={!!value.trim()}
            saving={busy}
            onSave={save}
            onReset={clear}
            small
            saveClassName="key-save"
            resetClassName="key-reset"
          />
        </div>
      )}
      {error && (
        <Notice kind="error" className="cs-why">
          {error}
        </Notice>
      )}
      <span className="nd-note">{known.note}</span>
    </div>
  );
};

// SecretsList is one view's rows: the names it always lists, then any other
// of its kind the list holds. It reads the list itself, and again after each
// write.
export const SecretsList: React.FC<{ api: SecretsApi; known: Known[]; prefix: string }> = ({ api, known, prefix }) => {
  const [list, setList] = useState<SecretStatus[] | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  // Set when a write was refused as changed elsewhere (412).
  const [stale, setStale] = useState(false);
  const [pendingReads, setPendingReads] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Writes on different rows can finish close together, starting overlapping
  // list reads. Only the latest read may replace the statuses or show an error.
  const asked = useRef(0);
  const reload = useCallback(() => {
    const n = ++asked.current;
    setError(null);
    return api.list().then(
      (l) => alive.current && n === asked.current && setList(l),
      (e: Error) => alive.current && n === asked.current && setError(e.message),
    );
  }, [api]);
  useEffect(() => {
    reload();
  }, [reload]);

  // Two rows can be recovering at once. The first read to finish must
  // not unlock a retry that still needs its version.
  const readAgain = () => {
    setPendingReads((n) => n + 1);
    return reload().finally(() => {
      if (alive.current) setPendingReads((n) => n - 1);
    });
  };
  const readError = error && (
    <Notice kind="error">
      {error}{' '}
      <Button kind="link" onClick={readAgain}>
        Read again
      </Button>
    </Notice>
  );
  if (list === undefined) return readError || <Loading />;
  if (list === null) return <p className="empty">This service keeps no secrets.</p>;
  const byName = new Map(list.map((s) => [s.name, s]));
  const rows: Known[] = [
    ...known,
    ...list
      .filter((s) => s.name.startsWith(prefix) && !known.some((k) => k.name === s.name))
      .map((s) => ({ name: s.name, label: s.name, placeholder: '', note: '' })),
  ];
  return (
    <div className="subs-list">
      {stale && !error && pendingReads === 0 && (
        <Notice kind="error" className="secrets-stale">
          It changed elsewhere. The list was read again.
        </Notice>
      )}
      {readError}
      {rows.map((k) => (
        <SecretRow
          key={k.name}
          known={k}
          status={byName.get(k.name)}
          api={api}
          reading={pendingReads > 0}
          onWritten={() => {
            setStale(false);
            readAgain();
          }}
          onStale={() => {
            setStale(true);
            readAgain();
          }}
        />
      ))}
    </div>
  );
};

interface SecretsPageProps {
  // Absent: a source without the secrets routes.
  api?: SecretsApi;
  // Where the integrations are read from, on a service that has them.
  // The packages, and an agent made from one.
  integrations?: Pick<DataSource, 'integrations' | 'listPackages' | 'createAgent'>;
  // Opens the Agents panel on an agent just made.
  onOpenAgent?: (a: SavedAgent) => void;
  // Absent: a source without API keys.
  keys?: ApiKeysApi;
  // Opens a session in the cockpit, where a turn's Stop is.
  onOpenSession?: (id: string) => void;
  // An agent's name by its id, for its key.
  agentName?: (id: string) => string | undefined;
  onBack: () => void;
  onApps?: () => void;
  onMachines?: () => void;
  onSettings?: () => void;
  version?: string;
  sourceLabel?: string;
  streamUp?: boolean;
  onDisconnect?: () => void;
  disconnectLabel?: string;
}

// The page: Models (/secrets), and each other view at its own hash, as the
// Machines page's views are.
export const SecretsPage: React.FC<SecretsPageProps> = ({ api, integrations: source, onOpenAgent, keys, onOpenSession, agentName, onBack, onApps, onMachines, onSettings, version, sourceLabel, streamUp, onDisconnect, disconnectLabel }) => {
  const [asked, setViewState] = useState<View>(() => viewOf(window.location.hash));
  // Whether this service's keys hold policies: undefined until it says, or
  // why it could not be read. One that has none shows the page as before.
  const [offered, setOffered] = useState<boolean | string | undefined>(keys ? undefined : false);
  useEffect(() => {
    let active = true;
    setOffered(keys ? undefined : false);
    keys?.offered().then(
      (yes) => active && setOffered(yes),
      (e: Error) => active && setOffered(e.message),
    );
    return () => {
      active = false;
    };
  }, [keys]);
  // Null: a service without integrations, which has no packages view either.
  const integrations = useIntegrations(source);
  const gone = asked === 'keys' ? offered === false : asked !== 'models' && integrations === null;
  const view = gone ? 'models' : asked;
  // A service without a view: its address says so.
  useEffect(() => {
    if (gone && window.location.hash === `#${asked}`) window.history.replaceState(null, '', window.location.pathname);
  }, [asked, gone]);
  useEffect(() => {
    const onHash = () => setViewState(viewOf(window.location.hash));
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, []);
  const setView = (v: View) => {
    setViewState(v);
    const hash = hashOf(v);
    if (window.location.hash !== hash) window.history.replaceState(null, '', `${window.location.pathname}${hash}`);
  };

  // The New API key dialog, over any view, and how many requests it has made.
  const [making, setMaking] = useState(false);
  const [sent, setSent] = useState(0);

  const names = VIEWS.filter(([v]) => (v === 'keys' ? offered === true : v === 'models' || !!integrations));
  const list = names.map(([v, name]) => (
    <a
      key={v}
      href={`/secrets${hashOf(v)}`}
      className={`prow pick${view === v ? ' on' : ''}`}
      data-part={v}
      aria-current={view === v}
      onClick={follow(() => setView(v))}
    >
      <span className="pr-n">{name}</span>
    </a>
  ));
  const title = VIEWS.find(([v]) => v === view)![1];

  const onOpenAgentRef = useRef(onOpenAgent);
  onOpenAgentRef.current = onOpenAgent;
  const packages = useMemo<PackagesApi | null>(() => {
    if (!source?.listPackages || !integrations) return null;
    return {
      list: () => source.listPackages!(),
      added: async () => (await integrations.list()).map((i) => i.name),
      // What it makes is changed where its kind lives: go there.
      add: async (p) => {
        if (p.kind === 'integration') {
          await integrations.add(p.package);
          return () => setView('integrations');
        }
        const a = await source.createAgent!({ from: { package: p.package } });
        return () => onOpenAgentRef.current?.(a);
      },
    };
  }, [source, integrations]);

  const main = view === 'keys' ? (
    keys && offered === true ? (
      <ApiKeysView api={keys} sent={sent} onNew={() => setMaking(true)} onOpenTurn={onOpenSession} agents={agentName} />
    ) : (
      <>
        <ColHead title="API keys" />
        <div className="colbody pg-body">{typeof offered === 'string' ? <Notice kind="error">{offered}</Notice> : <Loading />}</div>
      </>
    )
  ) : view === 'packages' ? (
    packages ? (
      <PackagesView title={title} api={packages} />
    ) : (
      <>
        <ColHead title={title} />
        <div className="colbody pg-body">
          <Loading />
        </div>
      </>
    )
  ) : view === 'integrations' && api ? (
    <IntegrationsView
      title={title}
      api={integrations ?? undefined}
      secrets={api}
      tokens={(a, of) => (
        <SecretsList
          api={a}
          known={of.map((i) => ({ name: i.secret, label: `${i.title} token`, placeholder: '', note: `Used by agents that call ${i.title}.` }))}
          prefix="integration/"
        />
      )}
    />
  ) : (
    <>
      <ColHead title={title} />
      <div className="colbody pg-body">
        {api ? <SecretsList api={api} known={MODELS} prefix="model/" /> : <p className="empty">This service keeps no secrets.</p>}
      </div>
    </>
  );
  const side = (
    <>
      <ColHead title="How it applies" />
      <div className="colbody pg-body">
        {(view === 'keys' ? KEYS_SIDE : view === 'packages' ? PACKAGES_SIDE : [...(view === 'integrations' ? INTEGRATIONS_SIDE : []), ...SIDE]).map((t, i) => (
          <p className="pg-note" key={i}>
            {t}
          </p>
        ))}
      </div>
    </>
  );

  return (
    <>
      <PageFrame
        title="Secrets"
        current="secrets"
        onBack={onBack}
        onApps={onApps}
        onMachines={onMachines}
        onSettings={onSettings}
        version={version}
        sourceLabel={sourceLabel}
        streamUp={streamUp}
        onDisconnect={onDisconnect}
        disconnectLabel={disconnectLabel}
        list={list}
        main={main}
        side={side}
      />
      {making && keys && <NewKeyDialog api={keys} onSent={() => setSent((n) => n + 1)} onHeld={() => setView('keys')} onClose={() => setMaking(false)} />}
    </>
  );
};
