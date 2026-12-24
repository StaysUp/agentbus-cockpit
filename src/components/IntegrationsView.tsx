import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  goesElsewhere,
  hostsOf,
  Integration,
  IntegrationPackage,
  IntegrationsApi,
  opensPullRequests,
  pullRequestRule,
  readinessOf,
  toolsOf,
} from '../data/integrations';
import { DataSource, SecretStatus } from '../types';
import { formatWhen } from '../utils/format';
import { PRODUCT } from '../words';
import { CardHead } from './ConnectStep';
import { Button, FieldLabel, NewButton, Select } from './Controls';
import { ConfirmDialog, Dialog, DialogActions } from './Dialog';
import { CopyButton } from './Icons';
import { Loading, Notice, WithCode } from './Notice';
import { ColHead } from './PageFrame';
import type { SecretsApi } from './SecretsPage';

// The Integrations view of the Secrets page (/secrets#integrations), on a
// service that has integrations: each one with what it offers and whether it
// is ready, "+ New" to add one from a package, and Remove. The tokens they
// use are the page's own secret rows, under it.
//
// Adding is two steps: the token goes to the secret store, then the
// integration is added. A failed second step leaves the token kept, so the
// form says so and the next try needs no token.

export const INTEGRATIONS_SIDE = [
  `An integration is another service agents reach through ${PRODUCT}, with a token ${PRODUCT} adds to each call.`,
  "Your Allow, Ask and Forbid rules decide each call by the tool's name, such as tool:github_create_pull_request. With the default rules every agent may use every tool. In Direct and Copy mode only Forbid applies.",
  'To change an integration, remove it and add it again.',
];

// What the cockpit knows of a package beyond what the service lists: the
// rights its token needs and how its inputs read. Another package shows its
// own text.
interface Known {
  rights: string;
  make: string;
  placeholder: string;
  labels: Record<string, { label: string; placeholder: string; shape: RegExp; wrong: string }>;
}
const KNOWN: Record<string, Known> = {
  github: {
    rights: 'Contents: read and write. Pull requests: read and write. Actions: read. Metadata: read.',
    make: 'Make a fine-grained token at GitHub with an expiry date. Give it only the repositories agents work in: they can read and push to every repository it reaches. GitHub decides what a push may change, so set the rulesets of those repositories first.',
    placeholder: 'github_pat_…',
    labels: {
      repo: {
        label: 'Repository for pull requests',
        placeholder: 'owner/repo',
        shape: /^[\w.-]+\/(\*|(?![\w.-]*\.git$)[\w.-]+)$/,
        wrong: 'Write it as owner/repo, or owner/* for every repository of the owner.',
      },
    },
  },
};

// useIntegrations asks the service once whether it has integrations:
// undefined while asking; null when it has none, or could not say.
export function useIntegrations(source: Pick<DataSource, 'integrations'> | undefined): IntegrationsApi | null | undefined {
  const [api, setApi] = useState<IntegrationsApi | null | undefined>(source?.integrations ? undefined : null);
  useEffect(() => {
    if (!source?.integrations) {
      setApi(null);
      return;
    }
    let live = true;
    source.integrations().then(
      (a) => live && setApi(a),
      () => live && setApi(null),
    );
    return () => {
      live = false;
    };
  }, [source]);
  return api;
}

const statusOf = (e: unknown) => (e as { status?: number } | null)?.status;
const titleOf = (i: Integration) => i.title || i.name;

// A save the person said no to: nothing was kept or sent.
export const saidNo = (e: unknown) => (e as { notSent?: unknown } | null)?.notSent === true;

// The question a token's save waits on: may it go to these hosts?
interface HostsAsk {
  title: string;
  why: string;
  hosts: string[];
  answer: (yes: boolean) => void;
}

interface Loaded {
  list: Integration[];
  packages: IntegrationPackage[];
  secrets: SecretStatus[];
}

export const IntegrationsView: React.FC<{
  title: string;
  // undefined while the service is asked.
  api: IntegrationsApi | undefined;
  secrets: SecretsApi;
  // The tokens' rows, over the secrets handed in.
  tokens: (api: SecretsApi) => React.ReactNode;
}> = ({ title, api, secrets, tokens }) => {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Integration | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Up one when a token changed here, so its row is read again.
  const [tokensKey, setTokensKey] = useState(0);
  // Only the newest read may land.
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (!api) return;
    const mine = ++seq.current;
    try {
      const [list, packages, kept] = await Promise.all([api.list(), api.packages(), secrets.list()]);
      if (mine !== seq.current) return;
      setData({ list, packages, secrets: kept ?? [] });
      setError(null);
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message);
    }
  }, [api, secrets]);
  useEffect(() => {
    void reload();
    return () => {
      seq.current++;
    };
  }, [reload]);

  // Every save of a token goes through here. One the service refused because
  // the integration is kept at another address asks the person once, with the
  // hosts the list gives, and goes again with those only on their yes.
  const [ask, setAsk] = useState<HostsAsk | null>(null);
  const [went, setWent] = useState<string | null>(null);
  const asked = useRef<HostsAsk | null>(null);
  // Leaving the page is a no.
  useEffect(() => () => asked.current?.answer(false), []);
  const tokenSecrets = useMemo<SecretsApi>(() => {
    const said = (st: SecretStatus) => {
      const i = st.integration;
      if (i?.hosts?.length) setWent(`The ${i.title || i.name} token goes to ${i.hosts.join(', ')}.`);
      return st;
    };
    return {
      list: secrets.list,
      remove: secrets.remove,
      put: async (n, v, version) => {
        setWent(null);
        try {
          return said(await secrets.put(n, v, version));
        } catch (e) {
          if (!goesElsewhere(e) || !api) throw e;
          const i = (await api.list().catch(() => [])).find((x) => x.secret === n);
          const hosts = i ? hostsOf(i) : [];
          if (!i || hosts.length === 0) throw e;
          // One question at a time: a newer one is a no to the one before.
          asked.current?.answer(false);
          const yes = await new Promise<boolean>((answer) => {
            asked.current = { title: titleOf(i), why: (e as Error).message, hosts, answer };
            setAsk(asked.current);
          });
          if (!yes) throw Object.assign(new Error('Nothing was kept or sent.'), { status: 409, notSent: true });
          return said(await secrets.put(n, v, version, hosts));
        }
      },
    };
  }, [secrets, api]);

  // The rows' writes also change whether an integration is ready.
  const rowSecrets = useMemo<SecretsApi>(() => {
    const then = <T,>(p: Promise<T>) => p.finally(() => void reload());
    return {
      list: secrets.list,
      put: (n, v, version) => then(tokenSecrets.put(n, v, version)),
      remove: (n, version) => {
        setWent(null);
        return then(tokenSecrets.remove(n, version));
      },
    };
    // tokensKey: a new object makes the rows read the list again.
  }, [secrets.list, tokenSecrets, reload, tokensKey]);
  const changed = useCallback(() => {
    setTokensKey((k) => k + 1);
    void reload();
  }, [reload]);

  const left = data?.packages.filter((p) => !data.list.some((i) => i.name === p.name)) ?? [];

  return (
    <>
      <ColHead title={title} action={left.length > 0 && <NewButton label="New integration" className="int-new" onClick={() => setAdding(true)} />} />
      <div className="colbody pg-body">
        {error && (
          <Notice kind="error">
            {error}{' '}
            <Button kind="link" onClick={() => void reload()}>
              Read again
            </Button>
          </Notice>
        )}
        {note && <Notice kind="warn">{note}</Notice>}
        {went && (
          <p className="nd-note int-went" role="status">
            {went}
          </p>
        )}
        {!data && !error && <Loading />}
        {data && (
          <>
            <h2 className="pg-ctl-h">Added</h2>
            {data.list.length === 0 && (
              <p className="empty">{left.length > 0 ? 'None. Add one with + New.' : `None, and this ${PRODUCT} has no package to add one from.`}</p>
            )}
            <div className="subs-list">
              {data.list.map((i) => (
                <Card key={i.name} of={i} secret={data.secrets.find((s) => s.name === i.secret)} onRemove={() => setRemoving(i)} />
              ))}
            </div>
          </>
        )}
        {api && (
          <>
            <h2 className="pg-ctl-h">Tokens</h2>
            {tokens(rowSecrets)}
          </>
        )}
      </div>
      {adding && api && data && api.simple && (
        <SaveTokenDialog
          api={api}
          asking={!!ask}
          secrets={tokenSecrets}
          packages={left}
          kept={data.secrets}
          onChanged={changed}
          onClose={() => setAdding(false)}
        />
      )}
      {adding && api && data && !api.simple && (
        <AddDialog
          api={api}
          secrets={tokenSecrets}
          packages={left}
          kept={data.secrets}
          onChanged={changed}
          onAdded={(i) => {
            setAdding(false);
            setNote(i.refused?.length ? `${titleOf(i)} sent these tools with a credential in them, so agents do not get them: ${i.refused.join(', ')}.` : null);
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {ask && (
        <ConfirmDialog
          className="int-hosts-ask"
          title={`Send the ${ask.title} token there?`}
          line={
            <>
              <p>{ask.why}</p>
              <div className="kvs">
                <span>It goes to</span>
                <span className="int-hosts">
                  {ask.hosts.map((h) => (
                    <div key={h}>
                      <code>{h}</code>
                    </div>
                  ))}
                </span>
              </div>
            </>
          }
          action="Send it there"
          busyAction="Sending…"
          onConfirm={async () => ask.answer(true)}
          onClose={() => {
            // After a yes this changes nothing: it is answered once.
            ask.answer(false);
            setAsk(null);
          }}
        />
      )}
      {removing && api && (
        <ConfirmDialog
          className="int-remove-ask"
          title={`Remove ${titleOf(removing)}?`}
          line={
            <>
              Agents lose its tools{removing.remote && ' and its git address'}. {PRODUCT} also removes the token it keeps.
              Everything at {titleOf(removing)} stays, the token too: revoke it there if you no longer need it. The record of past calls stays.
            </>
          }
          action="Remove"
          busyAction="Removing…"
          onConfirm={async () => {
            try {
              await api.remove(removing.name);
              setWent(null);
            } catch (e) {
              // Already removed is what was asked for. Any other refusal may
              // have done a part, so what is left is read again.
              if (statusOf(e) !== 404) throw e;
            } finally {
              changed();
            }
            setNote(null);
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
};

const KIND_WORDS: [string, string][] = [
  ['tool:read', 'Reads'],
  ['tool:send', 'Sends'],
  ['tool:delete', 'Deletes'],
];

const Card: React.FC<{
  of: Integration;
  secret?: SecretStatus;
  onRemove: () => void;
}> = ({ of: i, secret, onRemove }) => {
  const ready = readinessOf(i, secret);
  const { served, missing } = toolsOf(i);
  const pr = pullRequestRule(i);
  const repo = pr?.repo && !/[*,]/.test(pr.repo) ? pr.repo : '<owner>/<repo>';
  const address = i.remote && `$AGENTBUS_URL${i.remote}${repo}.git`;
  const rights = i.from && KNOWN[i.from.package]?.rights;
  return (
    <div className="connect-step int-card" data-integration={i.name}>
      <CardHead name={titleOf(i)} ok={ready.ok} state={ready.state} detail={`added ${formatWhen(i.added)}${i.from ? `, from ${i.from.package} v${i.from.version}` : ''}`}>
        <Button kind="secondary" small className="int-remove" onClick={onRemove}>
          Remove
        </Button>
      </CardHead>
      {ready.todo && <Notice kind="warn">{ready.todo}</Notice>}
      <div className="kvs">
        {KIND_WORDS.map(([kind, word]) => {
          const names = served.filter((t) => t.kind === kind).map((t) => t.name);
          return (
            names.length > 0 && (
              <React.Fragment key={kind}>
                <span>{word}</span>
                <span>{names.join(', ')}</span>
              </React.Fragment>
            )
          );
        })}
        {missing.length > 0 && (
          <>
            <span>Not offered</span>
            <span className="int-missing">{missing.join(', ')}</span>
          </>
        )}
        {pr?.repo && (
          <>
            <span>Pull requests</span>
            <span>
              in {pr.repo}
              {pr.head && `, from ${pr.head}`}
              {pr.base && `, onto ${pr.base}`}
            </span>
          </>
        )}
        {i.http && (
          <>
            <span>HTTP form</span>
            <span>{i.http.paths.map((p) => `${p.method} ${p.match}`).join(', ')}</span>
          </>
        )}
        {address && (
          <>
            <span>Git address</span>
            <span className="int-git">
              <code>{address}</code> <CopyButton text={address} />
            </span>
          </>
        )}
        {rights && (
          <>
            <span>Token rights</span>
            <span>{rights}</span>
          </>
        )}
      </div>
      {address && (
        <span className="nd-note">
          An agent can fetch from the git address and push to it with this token
          {opensPullRequests(i) && `, and open pull requests${pr?.head ? ` from ${pr.head} branches` : ''}`}. What a push may change is decided at{' '}
          {titleOf(i)}, by the token's rights and the repository's rulesets, so set those first. Your rules decide a fetch as{' '}
          <code>{i.name}_git_read</code> and a push as <code>{i.name}_git_push</code>.
        </span>
      )}
    </div>
  );
};

// What a try did, when it did not all work. Each part is said only when the
// service gave a definite answer or a read since shows it; else not known.
interface Outcome {
  // other: the typed token was not kept; one set before, or elsewhere, is.
  token: 'kept' | 'not kept' | 'not known' | 'other';
  integration: 'not added' | 'not known' | 'already added';
  why: string;
  // The service was reached and its server was not, or refused the token.
  server?: boolean;
}

const TOKEN_WORDS: Record<Outcome['token'], string> = {
  kept: 'Token: kept.',
  'not kept': 'Token: not kept.',
  'not known': 'Token: not known. Type it again, so Add uses that one.',
  other: 'The token you typed: not kept. Another one, set before or elsewhere, still is, and Add uses it while the field is empty.',
};

// Whether a failed write surely changed nothing: a refusal (4xx), or the
// service's own word for it. A 5xx, or no answer, does not say.
function surelyNot(e: unknown): boolean {
  const status = statusOf(e);
  return status !== undefined && (status < 500 || /nothing was added/.test((e as Error).message));
}

const AddDialog: React.FC<{
  api: IntegrationsApi;
  secrets: SecretsApi;
  packages: IntegrationPackage[];
  // The secrets as last read.
  kept: SecretStatus[];
  // Something was sent: what the page shows is read again.
  onChanged: () => void;
  onAdded: (i: Integration) => void;
  onClose: () => void;
}> = ({ api, secrets, packages, kept: keptAtOpen, onChanged, onAdded, onClose }) => {
  // The packages as they were when it opened: a read behind it changes none.
  const [offered] = useState(packages);
  const [picked, setPicked] = useState(offered[0].package);
  const pkg = offered.find((p) => p.package === picked) ?? offered[0];
  const known = KNOWN[pkg.package];
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [token, setToken] = useState('');
  const [kept, setKept] = useState(keptAtOpen);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const secret = `integration/${pkg.name}`;
  const current = kept.find((s) => s.name === secret && s.set);
  const usable = !!current && !current.unusable;
  const wrong = pkg.inputs.map(({ name }) => {
    const v = (inputs[name] ?? '').trim();
    const l = known?.labels[name];
    return v && l && !l.shape.test(v) ? l.wrong : '';
  });
  const ready = pkg.inputs.every(({ name }, n) => (inputs[name] ?? '').trim() && !wrong[n]) && (usable || !!token.trim());

  // The secrets as they are now; null when they cannot be read.
  const reread = async (): Promise<SecretStatus[] | null> => {
    const now = await secrets.list().catch(() => null);
    if (now && alive.current) setKept(now);
    return now;
  };

  const submit = async () => {
    if (busyRef.current || !ready) return;
    busyRef.current = true;
    setBusy(true);
    setOutcome(null);
    // The token leaves the page as it is sent, whatever the answer.
    const value = token.trim();
    setToken('');
    const added = await send(value).catch((err: Outcome) => err);
    busyRef.current = false;
    onChanged();
    if (!alive.current) return;
    setBusy(false);
    if ('token' in added) setOutcome(added);
    else onAdded(added);
  };

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    void submit();
  };

  // Where the token stands, by the secrets read now. typed: one was typed.
  // sent: the version it got; absent when it was not taken.
  const tokenNow = async (typed: boolean, sent?: string): Promise<Outcome['token']> => {
    const now = await reread();
    if (!now) return 'not known';
    const is = now.find((s) => s.name === secret && s.set && !s.unusable);
    if (!is) return 'not kept';
    return !typed || (sent !== undefined && is.version === sent) ? 'kept' : 'other';
  };

  // Both steps. It throws an Outcome.
  const send = async (value: string): Promise<Integration> => {
    const typed = !!value;
    // One already there: its token is not replaced from here.
    let before: Integration[];
    try {
      before = await api.list();
    } catch (e) {
      throw { token: await tokenNow(typed), integration: 'not known', why: `Nothing was sent: ${(e as Error).message}` } satisfies Outcome;
    }
    if (before.some((i) => i.name === pkg.name)) {
      throw { token: await tokenNow(typed), integration: 'already added', why: 'Nothing was sent. Close this to see it.' } satisfies Outcome;
    }
    let sent: string | undefined;
    if (typed) {
      try {
        const st = await secrets.put(secret, value, current?.version);
        sent = st.version;
        if (alive.current) setKept((l) => [...l.filter((s) => s.name !== secret), st]);
      } catch (e) {
        const now = await tokenNow(typed);
        throw { token: surelyNot(e) ? now : 'not known', integration: 'not added', why: (e as Error).message } satisfies Outcome;
      }
    }
    try {
      return await api.add(pkg.package, Object.fromEntries(pkg.inputs.map(({ name }) => [name, inputs[name].trim()])));
    } catch (e) {
      const sure = surelyNot(e);
      const now = await api.list().catch(() => null);
      const there = now?.find((i) => i.name === pkg.name);
      if (there && !sure) return there;
      const more = sure ? '' : now ? ' The list, read again, does not have it yet, and it may still be added.' : ' The list could not be read again.';
      throw {
        token: await tokenNow(typed, sent),
        integration: there ? 'already added' : sure ? 'not added' : 'not known',
        why: `${(e as Error).message.replace(/\.$/, '')}.${more}`,
        server: statusOf(e) === 502,
      } satisfies Outcome;
    }
  };

  return (
    // Not a form, as a secret's row is not: a browser offers to save the
    // password field of a form.
    <Dialog title="New integration" onClose={onClose} busy={busy} className="int-dialog">
      {offered.length > 1 ? (
        <div className="nd-field">
          <FieldLabel name="Integration" />
          <Select
            name="integration"
            label="Integration"
            value={pkg.package}
            disabled={busy}
            onChange={(v) => {
              setPicked(v);
              setInputs({});
              setToken('');
              setOutcome(null);
            }}
            options={offered.map((p) => ({ value: p.package, label: p.title }))}
          />
        </div>
      ) : (
        <div className="nd-field">
          <FieldLabel name="Integration" />
          <div className="int-one">{pkg.title}</div>
        </div>
      )}
      {pkg.inputs.map(({ name, input }, n) => (
        <label key={name}>
          <FieldLabel name={known?.labels[name]?.label ?? name} />
          <input
            type="text"
            name={name}
            placeholder={known?.labels[name]?.placeholder}
            value={inputs[name] ?? ''}
            disabled={busy}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setInputs({ ...inputs, [name]: e.target.value })}
            onKeyDown={onEnter}
          />
          <span className="nd-note">{wrong[n] || input.description}</span>
        </label>
      ))}
      <label>
        <FieldLabel name="Token" optional={usable} />
        <input
          type="password"
          name="token"
          placeholder={known?.placeholder}
          value={token}
          disabled={busy}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setToken(e.target.value)}
          onKeyDown={onEnter}
        />
        {usable && (
          <span className="nd-note int-kept">
            {PRODUCT} keeps one, set {formatWhen(current?.set_at) || 'earlier'}. Leave this empty to use it, or type another to replace it.
          </span>
        )}
        {known && (
          <>
            <span className="nd-note">{known.make}</span>
            <span className="nd-note int-rights">Rights it needs: {known.rights}</span>
          </>
        )}
      </label>
      {outcome && (
        <Notice kind="error" className="int-outcome" role="alert">
          {TOKEN_WORDS[outcome.token]} {pkg.title}: {outcome.integration}.
          <br />
          {outcome.why}
          <br />
          {outcome.server && `A token that is wrong, expired or short of a right can end this way too. `}
          {outcome.integration !== 'already added' && 'You can safely try again: Add reads the list first.'}
        </Notice>
      )}
      <DialogActions>
        <Button kind="primary" className="int-add" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? 'Adding…' : 'Add'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

// How long a save may take: the service reads the tools with the token, 30
// seconds at most, so a little more.
const CHECK_S = 35;

// 0.7.3: one step. The token is saved, and the save adds the integration: the
// service reads its tools with it once and says whether it is ready, and why
// not. No repository: the token's own rights decide what it reaches. A token
// kept from before can be tried again without typing it.
const SaveTokenDialog: React.FC<{
  api: IntegrationsApi;
  // The person is asked where the token may go: no check runs meanwhile.
  asking: boolean;
  secrets: SecretsApi;
  packages: IntegrationPackage[];
  kept: SecretStatus[];
  onChanged: () => void;
  onClose: () => void;
}> = ({ api, asking, secrets, packages, kept, onChanged, onClose }) => {
  const [offered] = useState(packages);
  const [picked, setPicked] = useState(offered[0].package);
  const pkg = offered.find((p) => p.package === picked) ?? offered[0];
  const known = KNOWN[pkg.package];
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(CHECK_S);
  // What the last try did: ready, or not and why, or the API's refusal.
  const [said, setSaid] = useState<{ ready: boolean; why?: string; kept?: boolean } | null>(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!busy || asking) return;
    setLeft(CHECK_S);
    const t = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(t);
  }, [busy, asking]);
  const secret = pkg.secret ?? `integration/${pkg.name}`;
  const current = kept.find((s) => s.name === secret && s.set);
  // Kept since it opened: a save keeps the token whatever the service said.
  const [keptNow, setKeptNow] = useState<Record<string, string | undefined>>({});
  const isKept = !!pkg.secret_set || pkg.package in keptNow;
  const again = isKept && !token.trim();

  const run = async (step: () => Promise<{ ready: boolean; why?: string; kept?: boolean }>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setSaid(null);
    let out: { ready: boolean; why?: string; kept?: boolean };
    let no = false;
    try {
      out = await step();
    } catch (e) {
      no = saidNo(e);
      out = { ready: false, why: (e as Error).message };
    }
    busyRef.current = false;
    onChanged();
    if (!alive.current) return;
    setBusy(false);
    if (out.ready || no) onClose();
    else setSaid(out);
  };
  const save = () =>
    run(async () => {
      // The token leaves the page as it is sent, whatever the answer.
      const value = token.trim();
      setToken('');
      const st = await secrets.put(secret, value, pkg.package in keptNow ? keptNow[pkg.package] : current?.version);
      setKeptNow((m) => ({ ...m, [pkg.package]: st.version }));
      const i = st.integration;
      // Kept whatever it says: the reply is 200 when the service refused it.
      return i ? { ready: i.ready, why: i.why, kept: true } : { ready: false, why: 'The token is kept, but AgentBus did not say what it did for the integration.', kept: true };
    });
  const retry = () =>
    run(async () => {
      const i = await api.add(pkg.package, {});
      return { ready: i.ready !== false, why: i.why, kept: true };
    });

  return (
    // Not a form, as a secret's row is not: a browser offers to save the
    // password field of a form.
    <Dialog title="New integration" onClose={onClose} busy={busy} className="int-dialog">
      <div className="nd-field">
        <FieldLabel name="Integration" />
        {offered.length > 1 ? (
          <Select
            name="integration"
            label="Integration"
            value={pkg.package}
            disabled={busy}
            onChange={(v) => {
              setPicked(v);
              setToken('');
              setSaid(null);
            }}
            options={offered.map((p) => ({ value: p.package, label: p.title }))}
          />
        ) : (
          <div className="int-one">{pkg.title}</div>
        )}
        {/* Why a kept token is not ready yet; before one is saved there is nothing to say. */}
        {pkg.secret_set && pkg.why && !said && <span className="nd-note int-why">{pkg.why}</span>}
      </div>
      <label>
        <FieldLabel name="Token" optional={isKept} />
        <input
          type="password"
          name="token"
          placeholder={known?.placeholder}
          value={token}
          disabled={busy}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setToken(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (token.trim()) void save();
          }}
        />
        {isKept && <span className="nd-note int-kept">{PRODUCT} keeps one. Leave this empty to try it again, or type another to replace it.</span>}
        {known && (
          <>
            <span className="nd-note">{known.make}</span>
            <span className="nd-note int-rights">Rights it needs: {known.rights}</span>
          </>
        )}
      </label>
      {busy && !asking && (
        <Notice kind="warn" className="int-checking" role="status">
          Checking the token with {pkg.title}. This can take up to {CHECK_S} seconds ({left} left).
        </Notice>
      )}
      {said && (
        <Notice kind="error" className="int-outcome" role="alert">
          {pkg.title}: not ready.{said.kept ? ' The token is kept.' : ''}
          {said.why && (
            <>
              <br />
              <WithCode text={said.why} />
            </>
          )}
        </Notice>
      )}
      <DialogActions>
        <Button kind="primary" className="int-add" onClick={() => void (again ? retry() : save())} disabled={busy || (!again && !token.trim())}>
          {busy ? 'Checking…' : again ? 'Try again' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
