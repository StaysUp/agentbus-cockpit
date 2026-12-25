import React, { useCallback, useEffect, useState } from 'react';
import { Integration, IntegrationsApi, SavedFor, toolsOf } from '../data/integrations';
import { CatalogPackage, needsOf } from '../data/packages';
import { DataSource, SecretStatus } from '../types';
import { formatWhen } from '../utils/format';
import { PRODUCT } from '../words';
import type { FootProps } from './ColumnFoot';
import { Button, NewButton } from './Controls';
import { ConfirmDialog } from './Dialog';
import { CopyButton, IntegrationIcon, Status } from './Icons';
import { InfoPanel, InfoPart } from './InfoPanel';
import { Needs } from './Need';
import { Loading, Notice } from './Notice';
import { PageFrame } from './PageFrame';
import { PackageText } from './PackagesPage';
import { Row, RowAction, Rows } from './Row';
import { CHANGED_ELSEWHERE, ReadError, SecretField, SecretsApi, statusOf, useRead } from './SecretField';

// The Integrations page (/integrations): the services agents reach through
// AgentBus, one row each, with what is wrong in the service's words. An
// integration's token is its one setting, so Edit sets it, on its own row.
// "+ New" goes to Packages, where one is added.

const titleOf = (i: { title?: string; name: string }) => i.title || i.name;

type Source = Pick<DataSource, 'integrations' | 'listPackages' | 'packageText'>;

interface Read {
  list: Integration[];
  packages: CatalogPackage[];
  secrets: SecretStatus[];
}

export const IntegrationsPage: React.FC<
  FootProps & { source: Source; secrets?: SecretsApi; onNew?: () => void }
> = ({ source, secrets, onNew, ...foot }) => {
  const [api, setApi] = useState<IntegrationsApi | null>(null);
  const read = useCallback(async (): Promise<Read | null> => {
    const a = (await source.integrations?.()) ?? null;
    setApi(a);
    if (!a) return null;
    // Without the packages a row has no short line, and without the secrets no
    // date: neither holds back the list.
    const [list, packages, kept] = await Promise.all([
      a.list(),
      source.listPackages?.().catch(() => []) ?? [],
      secrets?.list().catch(() => null) ?? null,
    ]);
    return { list, packages, secrets: kept ?? [] };
  }, [source, secrets]);
  const { value, error, reload } = useRead(read);

  // The rows whose token field the person opened or closed. One not touched
  // is open while its token is not set.
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [removing, setRemoving] = useState<{ of: Integration; token?: boolean } | null>(null);
  const [stale, setStale] = useState(false);
  // What the last save of a token said: where it goes, and the tools its
  // server sent with a credential in them.
  const [saved, setSaved] = useState<SavedFor | null>(null);
  // What the side panel shows: an integration, or the one need of it.
  const [info, setInfo] = useState<{ name: string; need?: string } | null>(null);
  const toggle = (name: string, need?: string) => setInfo((x) => (x?.name === name && x.need === need ? null : { name, need }));

  const packageOf = (i: Integration) => value?.packages.find((p) => p.kind === 'integration' && p.package === i.from?.package);
  // Nothing left to add: "+ New" would lead nowhere. Packages that could not be
  // read keep it.
  const offered = value?.packages.filter((p) => p.kind === 'integration') ?? [];
  const allAdded = offered.length > 0 && offered.every((p) => value?.list.some((i) => i.name === p.package));
  const shown = info && value?.list.find((i) => i.name === info.name);
  const need = shown && info.need ? needsOf(packageOf(shown)?.needs).find((n) => n.title === info.need) : undefined;
  // One removed is not in the list to show.
  useEffect(() => {
    if (info && value && !shown) setInfo(null);
  }, [info, value, shown]);

  const main = (
    <>
      <ReadError error={error} onAgain={reload} />
      {stale && <Notice kind="error">{CHANGED_ELSEWHERE}</Notice>}
      {!!saved?.refused?.length && (
        <Notice kind="warn">
          {titleOf(saved)} sent these tools with a credential in them, so agents do not get them: {saved.refused.join(', ')}.
        </Notice>
      )}
      {!!saved?.hosts?.length && (
        <p className="nd-note int-went" role="status">
          The {titleOf(saved)} token goes to {saved.hosts.join(', ')}.
        </p>
      )}
      {value === undefined && !error && <Loading />}
      {value === null && <p className="empty">This service has no integrations.</p>}
      {value?.list.length === 0 && <p className="empty">No integrations.</p>}
      {!!value?.list.length && (
        <Rows label="Integrations" columns={['Tools', 'Token set', 'Package', 'Added']}>
          {value.list.map((i) => {
            const title = titleOf(i);
            const pkg = packageOf(i);
            const token = value.secrets.find((s) => s.name === i.secret && s.set);
            const unmet = needsOf(pkg?.needs).filter((n) => n.met === false);
            const editing = !!(i.secret && secrets) && (open[i.name] ?? !(token || i.secret_set));
            const tools = toolsOf(i).served.length;
            return (
              <Row
                key={i.name}
                data-integration={i.name}
                icon={<IntegrationIcon />}
                name={title}
                status={
                  unmet.length > 0 ? (
                    <Needs of={unmet} open={info?.name === i.name ? info.need : undefined} onInfo={(n) => toggle(i.name, n.title)} />
                  ) : (
                    !i.ready && <Status state="needs" reason={i.why} />
                  )
                }
                line={pkg?.summary}
                data={[tools || undefined, formatWhen(token?.set_at), i.from && `${i.from.package} v${i.from.version}`, formatWhen(i.added)]}
                actions={
                  <>
                    <RowAction act="info" name={title} open={info?.name === i.name && !info.need} onClick={() => toggle(i.name)} />
                    {i.secret && secrets && (
                      <RowAction act="edit" name={title} open={editing} onClick={() => setOpen((o) => ({ ...o, [i.name]: !editing }))} />
                    )}
                    <RowAction act="remove" name={title} onClick={() => setRemoving({ of: i })} />
                  </>
                }
              >
                {editing && secrets && (
                  <SecretField
                    name={i.secret!}
                    label={`${title} token`}
                    status={token}
                    put={async (n, v, version) => {
                      setSaved(null);
                      const st = await secrets.put(n, v, version);
                      setSaved(st.integration ?? null);
                      return st;
                    }}
                    onSaved={() => {
                      setStale(false);
                      setOpen((o) => ({ ...o, [i.name]: false }));
                      reload();
                    }}
                    onStale={() => {
                      setStale(true);
                      reload();
                    }}
                    onCancel={token && (() => setOpen((o) => ({ ...o, [i.name]: false })))}
                  >
                    {token && (
                      <Button kind="secondary" small className="key-remove" onClick={() => setRemoving({ of: i, token: true })}>
                        Remove token
                      </Button>
                    )}
                  </SecretField>
                )}
              </Row>
            );
          })}
        </Rows>
      )}
    </>
  );

  const close = () => setInfo(null);
  const side = shown ? (
    need ? (
      <InfoPanel key={`${shown.name}/${need.title}`} title={`${titleOf(shown)}: ${need.title}`} text={need.how} onClose={close} />
    ) : (
      <InfoPanel key={shown.name} title={titleOf(shown)} onClose={close}>
        <Facts of={shown} why={needsOf(packageOf(shown)?.needs).some((n) => n.met === false) ? undefined : shown.why} />
        {shown.from && source.packageText && (
          <PackageText kind="integration" name={shown.from.package} needs={needsOf(packageOf(shown)?.needs)} read={source.packageText.bind(source)} />
        )}
      </InfoPanel>
    )
  ) : undefined;

  return (
    <>
      <PageFrame
        {...foot}
        title="Integrations"
        current="integrations"
        action={onNew && value && !allAdded && <NewButton label="New integration" className="new-integration" onClick={onNew} />}
        main={main}
        side={side}
      />
      {removing && api && (
        <ConfirmDialog
          className="int-remove-ask"
          title={`Remove ${removing.token ? `the ${titleOf(removing.of)} token` : titleOf(removing.of)}?`}
          line={
            removing.token ? (
              'Agents cannot use its tools until it is set again.'
            ) : (
              <>
                Agents lose its tools{removing.of.remote && ' and its git address'}, and {PRODUCT} removes its token. Everything at {titleOf(removing.of)} stays, the token too: revoke it
                there if you no longer need it.
              </>
            )
          }
          action="Remove"
          busyAction="Removing…"
          onConfirm={async () => {
            const { of, token } = removing;
            try {
              // At the version last read: after "changed elsewhere", the new one.
              if (token) await secrets!.remove(of.secret!, value?.secrets.find((s) => s.name === of.secret)?.version ?? '');
              else await api.remove(of.name);
            } catch (e) {
              // Already removed is what was asked for. Any other refusal may
              // have done a part, so what is left is read again.
              if (statusOf(e) === 412) setStale(true);
              if (statusOf(e) !== 404) throw e;
            } finally {
              reload();
            }
            setSaved(null);
            setStale(false);
            setOpen(({ [of.name]: _, ...rest }) => rest);
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
};

const KIND_WORDS: [string, string][] = [
  ['tool:read', 'Reads'],
  ['tool:write', 'Writes'],
  ['tool:send', 'Sends'],
  ['tool:delete', 'Deletes'],
];

// What an integration offers, by name, and its git address to copy. why is what
// is wrong with it, when that is not a need shown below.
const Facts: React.FC<{ of: Integration; why?: string }> = ({ of: i, why }) => {
  const { served, missing } = toolsOf(i);
  const address = i.remote && `$AGENTBUS_URL${i.remote}<owner>/<repo>.git`;
  const facts: [string, React.ReactNode][] = [
    ...KIND_WORDS.map(([kind, word]): [string, string] => [word, served.filter((t) => t.kind === kind).map((t) => t.name).join(', ')]),
    ['Not offered', missing.join(', ')],
    ['HTTP form', i.http?.paths.map((p) => `${p.method} ${p.match}`).join(', ')],
    [
      'Git address',
      address && (
        <>
          <code>{address}</code> <CopyButton text={address} />
        </>
      ),
    ],
  ];
  return (
    <InfoPart title="Offers">
      {!i.ready && why && <Notice kind="warn">{why}</Notice>}
      <div className="kvs">
        {facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <React.Fragment key={k}>
              <span>{k}</span>
              <span>{v}</span>
            </React.Fragment>
          ))}
      </div>
    </InfoPart>
  );
};
