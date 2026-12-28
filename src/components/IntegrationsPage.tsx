import React, { useCallback, useEffect, useState } from 'react';
import { Integration, IntegrationsApi, toolsOf } from '../data/integrations';
import { CatalogPackage, needsOf } from '../data/packages';
import { DataSource } from '../types';
import { formatWhen } from '../utils/format';
import { PRODUCT } from '../words';
import type { FootProps } from './ColumnFoot';
import { NewButton } from './Controls';
import { ConfirmDialog } from './Dialog';
import { CopyButton, IntegrationIcon, Status } from './Icons';
import { Facts, InfoPanel, InfoPart } from './InfoPanel';
import { Needs } from './Need';
import { Loading, Notice } from './Notice';
import { PageFrame } from './PageFrame';
import { PackageText } from './PackagesPage';
import { Row, RowAction, Rows } from './Row';
import { besides, ReadError, statusOf, useRead } from './SecretField';

// The Integrations page (/integrations): the services agents reach through
// AgentBus, one row each, with what is wrong in the service's words. Its token
// is a key, so it is set in Keys, Tokens, where the row's link goes. "+ New"
// goes to Packages, Integrations, where one is added.

const titleOf = (i: { title?: string; name: string }) => i.title || i.name;

type Source = Pick<DataSource, 'integrations' | 'listPackages' | 'packageText'>;

interface Read {
  list: Integration[];
  packages: CatalogPackage[];
}

export const IntegrationsPage: React.FC<
  FootProps & { source: Source; onNew?: () => void; onToken?: () => void }
> = ({ source, onNew, onToken, ...foot }) => {
  const [api, setApi] = useState<IntegrationsApi | null>(null);
  const [missed, setMissed] = useState<string | null>(null);
  const read = useCallback(async (): Promise<Read | null> => {
    const a = (await source.integrations?.()) ?? null;
    setApi(a);
    if (!a) return null;
    // Without the packages a row has no short line: they do not hold back the
    // list, and why they are missing shows above it.
    const missed: string[] = [];
    const [list, packages] = await Promise.all([a.list(), besides(source.listPackages?.(), [], missed)]);
    setMissed(missed.length > 0 ? missed.join(' ') : null);
    return { list, packages };
  }, [source]);
  const { value, error, reload } = useRead(read);

  const [removing, setRemoving] = useState<Integration | null>(null);
  // What the right pane shows: an integration, or the one need of it.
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
      <ReadError error={error ? null : missed} onAgain={reload} />
      {value === undefined && !error && <Loading />}
      {value === null && <p className="empty">This service has no integrations.</p>}
      {value?.list.length === 0 && <p className="empty">No integrations.</p>}
      {!!value?.list.length && (
        <Rows label="Integrations" columns={['Tools', 'Package', 'Added']}>
          {value.list.map((i) => {
            const title = titleOf(i);
            const pkg = packageOf(i);
            const unmet = needsOf(pkg?.needs).filter((n) => n.met === false);
            const tools = toolsOf(i).served.length;
            return (
              <Row
                key={i.name}
                data-integration={i.name}
                icon={<IntegrationIcon />}
                name={title}
                on={info?.name === i.name && !info.need}
                onSelect={() => toggle(i.name)}
                status={
                  unmet.length > 0 ? (
                    <Needs of={unmet} open={info?.name === i.name ? info.need : undefined} onInfo={(n) => toggle(i.name, n.title)} onToken={onToken} />
                  ) : (
                    !i.ready && <Status state="needs" reason={i.why} />
                  )
                }
                line={pkg?.summary}
                data={[tools || undefined, i.from && `${i.from.package} v${i.from.version}`, formatWhen(i.added)]}
                actions={<RowAction act="remove" name={title} onClick={() => setRemoving(i)} />}
              />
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
        <Facts
          of={[
            ['Package', shown.from && `${shown.from.package} v${shown.from.version}`],
            ['Added', formatWhen(shown.added)],
          ]}
        />
        <Offers of={shown} why={needsOf(packageOf(shown)?.needs).some((n) => n.met === false) ? undefined : shown.why} />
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
          title={`Remove ${titleOf(removing)}?`}
          line={
            removing.secret
              ? `Agents lose its tools and ${PRODUCT} forgets its token. To bring it back, add it from Packages and set the token again in Keys.`
              : 'Agents lose its tools. To bring it back, add it from Packages.'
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
              void reload();
            }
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
const Offers: React.FC<{ of: Integration; why?: string }> = ({ of: i, why }) => {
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
      <Facts of={facts} />
    </InfoPart>
  );
};
