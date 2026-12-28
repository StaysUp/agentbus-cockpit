import React, { useCallback, useEffect, useRef, useState } from 'react';
import { policyParts } from '../data/apiKeys';
import { CatalogPackage, Need, needsOf } from '../data/packages';
import { useHash } from '../page';
import { DataSource, SavedAgent } from '../types';
import { formatWhen } from '../utils/format';
import type { FootProps } from './ColumnFoot';
import { Button } from './Controls';
import { AgentIcon, IntegrationIcon } from './Icons';
import { Facts, InfoPanel, InfoPart, LongText } from './InfoPanel';
import { Needs } from './Need';
import { Loading, Notice } from './Notice';
import { PageFrame } from './PageFrame';
import { Row, Rows } from './Row';
import { besides, ReadError, useRead } from './SecretField';

// The Packages page: the ready-made agents (/packages) and integrations
// (/packages#integrations), one row each, with what each still needs. Add makes
// the agent or the integration, asks for nothing and stays here: the row then
// says it is added. It is changed on its own kind's page. A person makes no
// package here, so the page has no "+ New".

type Source = Pick<DataSource, 'integrations' | 'listPackages' | 'packageText' | 'listAgents' | 'createAgent'>;

const HEADINGS = { agent: 'Agents', integration: 'Integrations' };
const COLUMNS = { agent: ['Version', 'Its key may', 'Its key may not'], integration: ['Version'] };
const keyOf = (p: CatalogPackage) => `${p.kind}/${p.package}`;

export const PackagesPage: React.FC<
  FootProps & {
    source: Source;
    // The agent Add made: what the person should know of it, such as what its
    // key may do, is told on any page.
    onAgent: (a: SavedAgent) => void;
  }
> = ({ source, onAgent, ...foot }) => {
  const kind = useHash()[0] === '#integrations' ? 'integration' : 'agent';
  const [missed, setMissed] = useState<string | null>(null);
  const read = useCallback(async () => {
    const api = await source.integrations?.();
    if (!api || !source.listPackages) return null;
    // Without the other two lists every Add shows, and the service refuses:
    // why they are missing shows above the list.
    const missed: string[] = [];
    const [list, integrations, agents] = await Promise.all([
      source.listPackages(),
      besides(api.list(), [], missed),
      besides(source.listAgents?.(), [], missed),
    ]);
    setMissed(missed.length > 0 ? missed.join(' ') : null);
    return { list, integrations, agents, api };
  }, [source]);
  const { value, error, reload } = useRead(read);
  // What was made from a package and is still there: "Added", and when.
  const addedOf = (p: CatalogPackage) => {
    const agent = p.kind === 'agent' ? value?.agents.find((a) => a.from?.package === p.package) : undefined;
    const integration = p.kind === 'integration' ? value?.integrations.find((i) => i.name === p.package) : undefined;
    if (!agent && !integration) return undefined;
    return ['Added', formatWhen(agent?.created ?? integration?.added)].filter(Boolean).join(' ');
  };
  // The add under way, and the last refusal, each by its package.
  const [adding, setAdding] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ key: string; why: string } | null>(null);
  // What the right pane shows: a package, or the one need of it.
  const [info, setInfo] = useState<{ p: CatalogPackage; need?: Need } | null>(null);
  const toggle = (p: CatalogPackage, need?: Need) =>
    setInfo((x) => (x && keyOf(x.p) === keyOf(p) && x.need?.title === need?.title ? null : { p, need }));

  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const add = async (p: CatalogPackage) => {
    if (busy.current || !value) return;
    busy.current = true;
    setAdding(keyOf(p));
    setRefused(null);
    try {
      if (p.kind === 'integration') await value.api.add(p.package);
      else onAgent(await source.createAgent!({ from: { package: p.package } }));
      // Held until the list says so: a second press would add another.
      if (alive.current) await reload();
    } catch (e) {
      if (alive.current) setRefused({ key: keyOf(p), why: (e as Error).message });
    } finally {
      busy.current = false;
      if (alive.current) setAdding(null);
    }
  };

  const rows = value?.list.filter((p) => p.kind === kind);
  const main = (
    <>
      <ReadError error={error} onAgain={reload} />
      <ReadError error={error ? null : missed} onAgain={reload} />
      {value === undefined && !error && <Loading />}
      {value === null && <p className="empty">This service has no packages.</p>}
      {rows?.length === 0 && <p className="empty">No packages.</p>}
      {!!rows?.length && (
        <Rows label={HEADINGS[kind]} columns={COLUMNS[kind]}>
          {rows.map((p) => {
            const key = keyOf(p);
            const lines = policyParts(p.needs.policy);
            const added = addedOf(p);
            return (
              <Row
                key={key}
                data-package={key}
                icon={kind === 'agent' ? <AgentIcon /> : <IntegrationIcon />}
                name={p.title}
                on={!!info && !info.need && keyOf(info.p) === key}
                onSelect={source.packageText && (() => toggle(p))}
                status={
                  needsOf(p.needs).some((n) => n.met !== true) && (
                    <Needs of={needsOf(p.needs)} open={info && keyOf(info.p) === key ? info.need?.title : undefined} onInfo={(n) => toggle(p, n)} />
                  )
                }
                line={p.summary}
                data={[`v${p.version}`, ...(kind === 'agent' ? [lines.allow, lines.forbid] : [])]}
                actions={
                  added ? (
                    <span className="row-added">{added}</span>
                  ) : (
                    (kind === 'integration' || source.createAgent) && (
                      <Button kind="secondary" small className="pkg-add" aria-label={`Add ${p.title}`} disabled={adding !== null} onClick={() => void add(p)}>
                        {adding === key ? 'Adding…' : 'Add'}
                      </Button>
                    )
                  )
                }
              >
                {refused?.key === key && (
                  <Notice kind="error" role="alert">
                    {refused.why}
                  </Notice>
                )}
              </Row>
            );
          })}
        </Rows>
      )}
    </>
  );

  const close = () => setInfo(null);
  const side = info?.p.kind === kind ? (
    info.need ? (
      <InfoPanel key={`${keyOf(info.p)}/${info.need.title}`} title={`${info.p.title}: ${info.need.title}`} text={info.need.how} onClose={close} />
    ) : (
      <InfoPanel key={keyOf(info.p)} title={info.p.title} onClose={close}>
        <Facts
          of={[
            ['Version', `v${info.p.version}`],
            ['Its key may', info.p.kind === 'agent' && policyParts(info.p.needs.policy).allow],
            ['Its key may not', info.p.kind === 'agent' && policyParts(info.p.needs.policy).forbid],
          ]}
        />
        <PackageText kind={info.p.kind} name={info.p.package} needs={needsOf(info.p.needs)} read={source.packageText!.bind(source)} />
      </InfoPanel>
    )
  ) : undefined;

  return (
    <PageFrame {...foot} title={HEADINGS[kind]} current="packages" at={kind === 'agent' ? 'packages' : 'packages#integrations'} main={main} side={side} />
  );
};

// PackageText is a package's own long text, read when it is opened, then how
// to meet each of its needs.
export const PackageText: React.FC<{
  kind: string;
  name: string;
  needs: Need[];
  read: NonNullable<DataSource['packageText']>;
}> = ({ kind, name, needs, read }) => {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    let live = true;
    readRef.current(kind, name).then(
      (t) => live && setText(t),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [kind, name]);
  return (
    <>
      <InfoPart title="Description">
        {error && <Notice kind="error">{error}</Notice>}
        {text === null && !error && <Loading />}
        {text && <LongText text={text} />}
      </InfoPart>
      {needs.map((n) => (
        <InfoPart key={n.title} title={n.title}>
          <LongText text={n.how} />
        </InfoPart>
      ))}
    </>
  );
};
