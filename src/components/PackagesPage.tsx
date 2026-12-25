import React, { useCallback, useEffect, useRef, useState } from 'react';
import { policyParts } from '../data/apiKeys';
import { CatalogPackage, Need, needsOf } from '../data/packages';
import { DataSource, SavedAgent } from '../types';
import { formatWhen } from '../utils/format';
import type { FootProps } from './ColumnFoot';
import { AgentIcon, IntegrationIcon } from './Icons';
import { Facts, InfoPanel, InfoPart, LongText } from './InfoPanel';
import { Needs } from './Need';
import { Loading, Notice } from './Notice';
import { PageFrame } from './PageFrame';
import { Row, RowAction, Rows } from './Row';
import { ReadError, useRead } from './SecretField';

// The Packages page (/packages): the ready-made agents and integrations, one
// row each, with what each still needs. Add makes the agent or the
// integration and asks for nothing: it is changed on its own kind's page, so
// the person is taken there. A person makes no package here, so the page has
// no "+ New".

type Source = Pick<DataSource, 'integrations' | 'listPackages' | 'packageText' | 'createAgent'>;

const KINDS: { kind: CatalogPackage['kind']; heading: string; columns: string[] }[] = [
  { kind: 'agent', heading: 'Agents', columns: ['Version', 'Its key may', 'Its key may not'] },
  { kind: 'integration', heading: 'Integrations', columns: ['Version', 'Added'] },
];
const keyOf = (p: CatalogPackage) => `${p.kind}/${p.package}`;

export const PackagesPage: React.FC<
  FootProps & {
    source: Source;
    // Take the person to what Add made.
    // here says the page is still open, so the add may go on to the Agents page.
    onAgent: (a: SavedAgent, here: boolean) => void;
    onIntegration: () => void;
  }
> = ({ source, onAgent, onIntegration, ...foot }) => {
  const read = useCallback(async () => {
    const api = await source.integrations?.();
    if (!api || !source.listPackages) return null;
    // Without the second list every Add shows, and the service refuses.
    const [list, added] = await Promise.all([source.listPackages(), api.list().catch(() => [])]);
    return { list, added, api };
  }, [source]);
  const { value, error, reload } = useRead(read);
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
      if (p.kind === 'integration') {
        await value.api.add(p.package);
        if (alive.current) onIntegration();
      } else {
        const a = await source.createAgent!({ from: { package: p.package } });
        // Told on any page, so what its key may do is not missed.
        onAgent(a, alive.current);
      }
    } catch (e) {
      if (alive.current) setRefused({ key: keyOf(p), why: (e as Error).message });
    } finally {
      busy.current = false;
      if (alive.current) setAdding(null);
    }
  };

  const main = (
    <>
      <ReadError error={error} onAgain={reload} />
      {value === undefined && !error && <Loading />}
      {value === null && <p className="empty">This service has no packages.</p>}
      {value?.list.length === 0 && <p className="empty">No packages.</p>}
      {value &&
        KINDS.map(({ kind, heading, columns }) => {
          const rows = value.list.filter((p) => p.kind === kind);
          return (
            rows.length > 0 && (
              <React.Fragment key={kind}>
                <h2 className="pg-ctl-h">{heading}</h2>
                <Rows label={heading} columns={columns}>
                  {rows.map((p) => {
                    const key = keyOf(p);
                    // An integration can be added once; its row then says when.
                    const has = kind === 'integration' ? value.added.find((i) => i.name === p.package) : undefined;
                    const lines = policyParts(p.needs.policy);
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
                        data={[`v${p.version}`, ...(kind === 'agent' ? [lines.allow, lines.forbid] : [formatWhen(has?.added)])]}
                        actions={
                          !has &&
                          (kind === 'integration' || source.createAgent) && <RowAction act="add" name={p.title} disabled={adding !== null} onClick={() => void add(p)} />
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
              </React.Fragment>
            )
          );
        })}
    </>
  );

  const close = () => setInfo(null);
  const side = info ? (
    info.need ? (
      <InfoPanel key={`${keyOf(info.p)}/${info.need.title}`} title={`${info.p.title}: ${info.need.title}`} text={info.need.how} onClose={close} />
    ) : (
      <InfoPanel key={keyOf(info.p)} title={info.p.title} onClose={close}>
        <Facts
          of={[
            ['Version', `v${info.p.version}`],
            ['Its key may', info.p.kind === 'agent' && policyParts(info.p.needs.policy).allow],
            ['Its key may not', info.p.kind === 'agent' && policyParts(info.p.needs.policy).forbid],
            ['Added', info.p.kind === 'integration' && formatWhen(value?.added.find((i) => i.name === info.p.package)?.added)],
          ]}
        />
        <PackageText kind={info.p.kind} name={info.p.package} needs={needsOf(info.p.needs)} read={source.packageText!.bind(source)} />
      </InfoPanel>
    )
  ) : undefined;

  return <PageFrame {...foot} title="Packages" current="packages" main={main} side={side} />;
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
