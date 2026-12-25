import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Integration, IntegrationsApi, opensPullRequests, toolsOf } from '../data/integrations';
import { DataSource } from '../types';
import { formatWhen } from '../utils/format';
import { PRODUCT } from '../words';
import { CardHead } from './ConnectStep';
import { Button } from './Controls';
import { ConfirmDialog } from './Dialog';
import { CopyButton } from './Icons';
import { Loading, Notice } from './Notice';
import { ColHead } from './PageFrame';
import type { SecretsApi } from './SecretsPage';

// The Integrations view of the Secrets page (/secrets#integrations): each
// integration added, with what it offers and whether it is ready, in the
// service's words, and Remove. Its token is its setting: one row each, under
// them. One is added on the Packages view.

export const INTEGRATIONS_SIDE = [
  `An integration is another service agents reach through ${PRODUCT}, with a token ${PRODUCT} adds to each call.`,
  "Your Allow, Ask and Forbid rules decide each call by the tool's name, such as tool:github_create_pull_request. With the default rules every agent may use every tool. In Direct and Copy mode only Forbid applies.",
  'It is added from its package, then its token is set here.',
];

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
const titleOf = (i: { title?: string; name: string }) => i.title || i.name;

export const IntegrationsView: React.FC<{
  title: string;
  // undefined while the service is asked.
  api: IntegrationsApi | undefined;
  secrets: SecretsApi;
  // The rows of the integrations' tokens, over the secrets handed in.
  tokens: (api: SecretsApi, of: { secret: string; title: string }[]) => React.ReactNode;
}> = ({ title, api, secrets, tokens }) => {
  const [list, setList] = useState<Integration[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Integration | null>(null);
  // What the last save of a token said: where it goes, and the tools its
  // server sent with a credential in them.
  const [went, setWent] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  // Up one when an integration was removed, so the tokens are read again.
  const [tokensKey, setTokensKey] = useState(0);
  // Only the newest read may land.
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (!api) return;
    const mine = ++seq.current;
    try {
      const l = await api.list();
      if (mine !== seq.current) return;
      setList(l);
      setError(null);
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message);
    }
  }, [api]);
  useEffect(() => {
    void reload();
    return () => {
      seq.current++;
    };
  }, [reload]);

  // A token's write changes whether its integration is ready.
  const rowSecrets = useMemo<SecretsApi>(() => {
    const then = <T,>(p: Promise<T>) => {
      setWent(null);
      setRefused(null);
      return p.finally(() => void reload());
    };
    return {
      list: secrets.list,
      put: async (n, v, version) => {
        const st = await then(secrets.put(n, v, version));
        const i = st.integration;
        if (i?.hosts?.length) setWent(`The ${titleOf(i)} token goes to ${i.hosts.join(', ')}.`);
        if (i?.refused?.length) setRefused(`${titleOf(i)} sent these tools with a credential in them, so agents do not get them: ${i.refused.join(', ')}.`);
        return st;
      },
      remove: (n, version) => then(secrets.remove(n, version)),
    };
    // tokensKey: a new object makes the rows read the list again.
  }, [secrets, reload, tokensKey]);

  const taking = (list ?? []).flatMap((i) => (i.secret ? [{ secret: i.secret, title: titleOf(i) }] : []));

  return (
    <>
      <ColHead title={title} />
      <div className="colbody pg-body">
        {error && (
          <Notice kind="error">
            {error}{' '}
            <Button kind="link" onClick={() => void reload()}>
              Read again
            </Button>
          </Notice>
        )}
        {refused && <Notice kind="warn">{refused}</Notice>}
        {went && (
          <p className="nd-note int-went" role="status">
            {went}
          </p>
        )}
        {!list && !error && <Loading />}
        {list && (
          <>
            <h2 className="pg-ctl-h">Added</h2>
            {list.length === 0 && <p className="empty">None. Add one from Packages.</p>}
            <div className="subs-list">
              {list.map((i) => (
                <Card key={i.name} of={i} onRemove={() => setRemoving(i)} />
              ))}
            </div>
          </>
        )}
        {taking.length > 0 && (
          <>
            <h2 className="pg-ctl-h">Tokens</h2>
            {tokens(rowSecrets, taking)}
          </>
        )}
      </div>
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
            } catch (e) {
              // Already removed is what was asked for. Any other refusal may
              // have done a part, so what is left is read again.
              if (statusOf(e) !== 404) throw e;
            } finally {
              setTokensKey((k) => k + 1);
              void reload();
            }
            setWent(null);
            setRefused(null);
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
  onRemove: () => void;
}> = ({ of: i, onRemove }) => {
  const { served, missing } = toolsOf(i);
  const address = i.remote && `$AGENTBUS_URL${i.remote}<owner>/<repo>.git`;
  return (
    <div className="connect-step int-card" data-integration={i.name}>
      <CardHead name={titleOf(i)} ok={i.ready} state={i.ready ? 'ready' : 'not ready'} detail={`added ${formatWhen(i.added)}${i.from ? `, from ${i.from.package} v${i.from.version}` : ''}`}>
        <Button kind="secondary" small className="int-remove" onClick={onRemove}>
          Remove
        </Button>
      </CardHead>
      {!i.ready && i.why && <Notice kind="warn">{i.why}</Notice>}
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
      </div>
      {address && (
        <span className="nd-note">
          An agent can fetch from the git address and push to it with this token
          {opensPullRequests(i) && ', and open pull requests'}. What a push may change is decided at{' '}
          {titleOf(i)}, by the token's rights and the repository's rulesets, so set those first. Your rules decide a fetch as{' '}
          <code>{i.name}_git_read</code> and a push as <code>{i.name}_git_push</code>.
        </span>
      )}
    </div>
  );
};
