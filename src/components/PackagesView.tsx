import React, { useCallback, useEffect, useRef, useState } from 'react';
import { policyWords } from '../data/apiKeys';
import { CatalogPackage } from '../data/packages';
import { PRODUCT } from '../words';
import { CardHead } from './ConnectStep';
import { Button } from './Controls';
import { Loading, Notice, WithCode } from './Notice';
import { ColHead } from './PageFrame';

// The Packages view of the Secrets page (/secrets#packages): the catalog. Each
// package with what it is, what it needs and whether that is met now, as the
// service says. Add makes the agent or the integration and asks for nothing;
// it is changed where its kind lives, so the person is taken there.

export const PACKAGES_SIDE = [
  `A package is a ready-made agent or integration that comes with ${PRODUCT}. Add makes it as the package says.`,
  'A need that is not met does not stop Add. The added agent or integration then says what it still needs.',
];

export interface PackagesApi {
  list: () => Promise<CatalogPackage[]>;
  // The names of the integrations added already: each can be added once.
  added: () => Promise<string[]>;
  // Makes it, and answers what takes the person to it.
  add: (p: CatalogPackage) => Promise<() => void>;
}

const KINDS: [CatalogPackage['kind'], string][] = [
  ['agent', 'Agents'],
  ['integration', 'Integrations'],
];
const keyOf = (p: CatalogPackage) => `${p.kind}/${p.package}`;

export const PackagesView: React.FC<{ title: string; api: PackagesApi }> = ({ title, api }) => {
  const [list, setList] = useState<CatalogPackage[] | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The add under way, and the last refusal, each by its package.
  const [adding, setAdding] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ key: string; why: string } | null>(null);
  const busy = useRef(false);
  // Only the newest read may land, and nothing after the page is left.
  const seq = useRef(0);

  const read = useCallback(async () => {
    const mine = ++seq.current;
    try {
      // Without the second list every Add shows, and the service refuses.
      const [l, a] = await Promise.all([api.list(), api.added().catch(() => [])]);
      if (mine !== seq.current) return;
      setList(l);
      setAdded(a);
      setError(null);
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message);
    }
  }, [api]);
  useEffect(() => {
    void read();
    return () => {
      seq.current++;
    };
  }, [read]);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const add = async (p: CatalogPackage) => {
    if (busy.current) return;
    busy.current = true;
    setAdding(keyOf(p));
    setRefused(null);
    try {
      const go = await api.add(p);
      if (alive.current) go();
    } catch (e) {
      if (alive.current) setRefused({ key: keyOf(p), why: (e as Error).message });
    } finally {
      busy.current = false;
      if (alive.current) setAdding(null);
    }
  };

  return (
    <>
      <ColHead title={title} />
      <div className="colbody pg-body">
        {error && (
          <Notice kind="error">
            {error}{' '}
            <Button kind="link" onClick={() => void read()}>
              Read again
            </Button>
          </Notice>
        )}
        {!list && !error && <Loading />}
        {list?.length === 0 && <p className="empty">None.</p>}
        {list &&
          KINDS.map(([kind, heading]) => {
            const rows = list.filter((p) => p.kind === kind);
            return (
              rows.length > 0 && (
                <React.Fragment key={kind}>
                  <h2 className="pg-ctl-h">{heading}</h2>
                  <div className="subs-list">
                    {rows.map((p) => {
                      const key = keyOf(p);
                      const has = kind === 'integration' && added.includes(p.package);
                      return (
                        <div key={key} className="connect-step int-card" data-package={key}>
                          <CardHead name={p.title} ok state={has ? 'added' : undefined} detail={`${p.package} v${p.version}`}>
                            {!has && (
                              <Button kind="secondary" small className="pkg-add" onClick={() => void add(p)} disabled={adding !== null}>
                                {adding === key ? 'Adding…' : 'Add'}
                              </Button>
                            )}
                          </CardHead>
                          {p.summary && <span className="nd-note">{p.summary}</span>}
                          <Needs of={p} />
                          {refused?.key === key && (
                            <Notice kind="error" role="alert">
                              {refused.why}
                            </Notice>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </React.Fragment>
              )
            );
          })}
      </div>
    </>
  );
};

// What a package needs: each need with whether it is met now and how to meet
// it, and the lines an agent's key gets.
const Needs: React.FC<{ of: CatalogPackage }> = ({ of: { needs } }) => {
  const rows = [...(needs.secret ? [{ name: 'Token', ...needs.secret }] : []), ...(needs.runner ?? [])];
  if (rows.length === 0 && !needs.policy) return null;
  return (
    <div className="kvs">
      {rows.map((n) => (
        <React.Fragment key={n.name}>
          <span>{n.name}</span>
          <span className="pkg-need">
            {n.met !== undefined && <span className={`cs-status ${n.met ? 'ok' : 'warn'}`}>{n.met ? 'met' : 'not met'}</span>} <WithCode text={n.how} />
          </span>
        </React.Fragment>
      ))}
      {needs.policy && (
        <>
          <span>Its key</span>
          <span>{policyWords(needs.policy).join(' ')}</span>
        </>
      )}
    </div>
  );
};
