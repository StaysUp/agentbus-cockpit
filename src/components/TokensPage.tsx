import React, { useCallback, useEffect, useState } from 'react';
import { Integration, SavedFor } from '../data/integrations';
import { CatalogPackage, needsOf } from '../data/packages';
import { DataSource, SecretStatus } from '../types';
import { formatWhen } from '../utils/format';
import type { FootProps } from './ColumnFoot';
import { ConfirmDialog } from './Dialog';
import { KeyIcon, Status } from './Icons';
import { Facts, InfoPanel } from './InfoPanel';
import { Needs } from './Need';
import { Loading, Notice } from './Notice';
import { PageFrame } from './PageFrame';
import { Row, RowAction, Rows } from './Row';
import { besides, CHANGED_ELSEWHERE, ReadError, SecretField, SecretsApi, setterWords, statusOf, useRead } from './SecretField';

// The Tokens page (/tokens): the token of each integration that takes one, one
// row each, named after its integration. One not set yet has its field open.
// The integrations themselves are in Library (IntegrationsPage).

interface TokenRow {
  of: Integration;
  secret: string;
  title: string;
  token?: SecretStatus;
  pkg?: CatalogPackage;
}

export const TokensPage: React.FC<FootProps & { source: Pick<DataSource, 'integrations' | 'listPackages'>; api: SecretsApi }> = ({ source, api, ...foot }) => {
  const [missed, setMissed] = useState<string | null>(null);
  const read = useCallback(async (): Promise<TokenRow[] | string> => {
    const integrations = await source.integrations?.();
    if (!integrations) return 'This service has no integrations.';
    // The packages only add how to make a token: without them the rows stay,
    // and why they are missing shows above them.
    const missed: string[] = [];
    const [list, secrets, packages] = await Promise.all([integrations.list(), api.list(), besides(source.listPackages?.(), [], missed)]);
    setMissed(missed.length > 0 ? missed.join(' ') : null);
    if (!secrets) return 'This service keeps no tokens.';
    return list.flatMap((i) =>
      i.secret
        ? [
            {
              of: i,
              secret: i.secret,
              title: i.title || i.name,
              token: secrets.find((s) => s.name === i.secret && s.set),
              pkg: packages.find((p) => p.kind === 'integration' && p.package === i.from?.package),
            },
          ]
        : [],
    );
  }, [source, api]);
  const { value, error, reload } = useRead(read);
  // The rows, or why there are none.
  const rows = typeof value === 'string' ? undefined : value;

  // The rows whose field the person opened or closed. One not touched is open
  // while its token is not set.
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [removing, setRemoving] = useState<TokenRow | null>(null);
  const [stale, setStale] = useState(false);
  // What the last save said: where the token goes, and the tools its server
  // sent with a credential in them.
  const [saved, setSaved] = useState<SavedFor | null>(null);
  // What the right pane shows: a token, or how to make one.
  const [info, setInfo] = useState<{ secret: string; how?: boolean } | null>(null);
  const toggle = (secret: string, how = false) => setInfo((x) => (x?.secret === secret && !!x.how === how ? null : { secret, how }));
  const shown = info && rows?.find((r) => r.secret === info.secret);
  const need = (r: TokenRow) => needsOf(r.pkg?.needs.secret && { secret: r.pkg.needs.secret }).find((n) => n.met === false);
  const how = shown && info.how ? need(shown) : undefined;
  // Nothing to show: a token's row that is gone, or how to make a token that is
  // now set.
  const over = !!info && !!rows && (!shown || (!!info.how && !how));
  useEffect(() => {
    if (over) setInfo(null);
  }, [over]);
  const savedTitle = saved && (saved.title || saved.name);
  const onStale = () => {
    setStale(true);
    void reload();
  };

  const main = (
    <>
      <ReadError error={error} onAgain={reload} />
      <ReadError error={error ? null : missed} onAgain={reload} />
      {stale && <Notice kind="error">{CHANGED_ELSEWHERE}</Notice>}
      {!!saved?.refused?.length && (
        <Notice kind="warn">
          {savedTitle} sent these tools with a credential in them, so agents do not get them: {saved.refused.join(', ')}.
        </Notice>
      )}
      {!!saved?.hosts?.length && (
        <p className="nd-note int-went" role="status">
          The {savedTitle} token goes to {saved.hosts.join(', ')}.
        </p>
      )}
      {value === undefined && !error && <Loading />}
      {typeof value === 'string' && <p className="empty">{value}</p>}
      {rows?.length === 0 && <p className="empty">No integration needs a token.</p>}
      {!!rows?.length && (
        <Rows label="Tokens" columns={['Set', 'Set by']}>
          {rows.map((r) => {
            const { of, secret, title, token } = r;
            const label = `${title} token`;
            const unmet = need(r);
            const editing = open[secret] ?? !(token || of.secret_set);
            return (
              <Row
                key={secret}
                data-token={secret}
                icon={<KeyIcon />}
                name={label}
                on={info?.secret === secret && !info.how}
                onSelect={() => toggle(secret)}
                status={
                  token?.unusable ? (
                    <Status state="refused" reason="It cannot be used. Set it again." />
                  ) : unmet ? (
                    <Needs of={[unmet]} open={info?.secret === secret && info.how ? unmet.title : undefined} onInfo={() => toggle(secret, true)} />
                  ) : (
                    !of.ready && <Status state="needs" reason={of.why} />
                  )
                }
                line={`For the ${title} integration`}
                data={[formatWhen(token?.set_at), setterWords(token?.set_by) || undefined]}
                actions={
                  <>
                    <RowAction act="edit" name={label} open={editing} onClick={() => setOpen((o) => ({ ...o, [secret]: !editing }))} />
                    {token && <RowAction act="remove" name={label} onClick={() => setRemoving(r)} />}
                  </>
                }
              >
                {editing && (
                  <SecretField
                    name={secret}
                    label={label}
                    status={token}
                    put={async (n, v, version) => {
                      setSaved(null);
                      const st = await api.put(n, v, version);
                      setSaved(st.integration ?? null);
                      return st;
                    }}
                    onSaved={() => {
                      setStale(false);
                      setOpen((o) => ({ ...o, [secret]: false }));
                      void reload();
                    }}
                    onStale={onStale}
                    onCancel={token && (() => setOpen((o) => ({ ...o, [secret]: false })))}
                  />
                )}
              </Row>
            );
          })}
        </Rows>
      )}
    </>
  );

  const close = () => setInfo(null);
  return (
    <>
      <PageFrame
        {...foot}
        title="Tokens"
        current="tokens"
        main={main}
        side={
          shown &&
          !over &&
          (how ? (
            <InfoPanel key={`${shown.secret}/how`} title={`${shown.title}: ${how.title}`} text={how.how} onClose={close} />
          ) : (
            <InfoPanel key={shown.secret} title={`${shown.title} token`} onClose={close}>
              <Facts
                of={[
                  ['For', `The ${shown.title} integration`],
                  ['Set', formatWhen(shown.token?.set_at)],
                  ['Set by', setterWords(shown.token?.set_by)],
                  ['Kept as', <code>{shown.secret}</code>],
                ]}
              />
            </InfoPanel>
          ))
        }
      />
      {removing?.token && (
        <ConfirmDialog
          className="key-remove-ask"
          title={`Remove the ${removing.title} token?`}
          line="Agents cannot use its tools. To bring it back, set the token again."
          action="Remove"
          busyAction="Removing…"
          onConfirm={async () => {
            try {
              // At the version last read: after "changed elsewhere", the new one.
              await api.remove(removing.secret, rows?.find((r) => r.secret === removing.secret)?.token?.version ?? '');
            } catch (e) {
              if (statusOf(e) === 412) onStale();
              // Already removed is what was asked for.
              if (statusOf(e) !== 404) throw e;
            }
            setSaved(null);
            setStale(false);
            setOpen(({ [removing.secret]: _, ...rest }) => rest);
            void reload();
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
};
