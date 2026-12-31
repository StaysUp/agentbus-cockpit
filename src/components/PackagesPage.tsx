import React, { useCallback, useEffect, useRef, useState } from 'react';
import { policyParts } from '../data/apiKeys';
import { AutomationFacts, AutomationsApi, nameWords } from '../data/automations';
import type { Integration, IntegrationsApi } from '../data/integrations';
import { CatalogPackage, Need, needsOf, PACKAGE_KINDS, PackageKind } from '../data/packages';
import { type Place, useHash } from '../page';
import { AppSummary, DataSource, SavedAgent } from '../types';
import { formatWhen } from '../utils/format';
import { SaveWarnings } from './AgentsColumn';
import { NewAutomationDialog } from './AutomationForms';
import type { FootProps } from './ColumnFoot';
import { Button } from './Controls';
import { AgentIcon, AppIcon, AutomationIcon, IntegrationIcon } from './Icons';
import { Facts, InfoPanel, InfoPart, LongText } from './InfoPanel';
import { Needs } from './Need';
import { Loading, Notice } from './Notice';
import { PageFrame } from './PageFrame';
import { Row, Rows } from './Row';
import { ReadError, useRead } from './SecretField';

// The Packages page: what can be added, one kind at a time (/packages is the
// agents, /packages#tools the tools), one row each, with what each still needs.
// Add makes it and stays here: the row then says it is added. Only an automation
// asks for something first, in the Automations page's own form. What was made is
// changed on its own kind's page. A person makes no package here, so the page
// has no "+ New".

type Source = Pick<DataSource, 'integrations' | 'automations' | 'listPackages' | 'packageText' | 'listAgents' | 'createAgent' | 'listApps' | 'addApp'>;

// What the page read: the catalog, what is made of each kind, and the two APIs
// that have their own.
interface Read {
  list: CatalogPackage[];
  agents: SavedAgent[];
  automations: AutomationFacts[];
  tools: AppSummary[];
  integrations: Integration[];
  integrationsApi: IntegrationsApi;
  automationsApi: AutomationsApi | undefined;
}

interface KindFacts {
  at: Place;
  label: string;
  icon: React.ReactNode;
  // The columns after the version, and a package's values in them.
  columns?: string[];
  data?: (p: CatalogPackage) => (string | undefined)[];
  // What was made from the package and is still there, and when it was made,
  // where the service says.
  added: (r: Read, name: string) => { when?: string } | undefined;
  // How it is added. undefined: this source cannot. 'form': the form asks first.
  add: (r: Read, source: Source, onAgent: (a: SavedAgent) => void) => ((name: string) => Promise<unknown>) | 'form' | undefined;
}

const KINDS: Record<PackageKind, KindFacts> = {
  agent: {
    at: 'packages',
    label: 'Agents',
    icon: <AgentIcon />,
    columns: ['Its key may', 'Its key may not'],
    data: (p) => {
      const lines = policyParts(p.needs.policy);
      return [lines.allow, lines.forbid];
    },
    added: (r, name) => {
      const a = r.agents.find((x) => x.from?.package === name && x.from.source !== 'file');
      return a && { when: a.created };
    },
    add: (_r, source, onAgent) => source.createAgent && (async (name) => onAgent(await source.createAgent!({ from: { package: name } }))),
  },
  automation: {
    at: 'packages#automations',
    label: 'Automations',
    icon: <AutomationIcon />,
    added: (r, name) => {
      const a = r.automations.find((x) => x.name === name);
      return a && { when: a.added };
    },
    add: (r) => (r.automationsApi ? 'form' : undefined),
  },
  tool: {
    at: 'packages#tools',
    label: 'Tools',
    icon: <AppIcon />,
    added: (r, name) => (r.tools.some((x) => x.name === name) ? {} : undefined),
    add: (_r, source) => source.addApp && ((name) => source.addApp!({ from: { package: name } })),
  },
  integration: {
    at: 'packages#integrations',
    label: 'Integrations',
    icon: <IntegrationIcon />,
    added: (r, name) => {
      const i = r.integrations.find((x) => x.name === name);
      return i && { when: i.added };
    },
    add: (r) => (name) => r.integrationsApi.add(name),
  },
};
const keyOf = (p: CatalogPackage) => `${p.kind}/${p.package}`;

export const PackagesPage: React.FC<
  FootProps & {
    source: Source;
    // The agent saved last, and the one Add made: what the service warned of is
    // said here too.
    saved?: SavedAgent | null;
    onAgent: (a: SavedAgent) => void;
  }
> = ({ source, saved, onAgent, ...foot }) => {
  const [hash] = useHash();
  const kind = PACKAGE_KINDS.find((k) => KINDS[k].at === `packages${hash}`) ?? 'agent';
  const { at, label, icon, columns = [], data = () => [], ...of } = KINDS[kind];
  const read = useCallback(async (): Promise<Read> => {
    const integrationsApi = source.integrations!();
    const automationsApi = source.automations?.();
    // Without the lists of what is made every Add shows, and the service refuses.
    const [list, agents, automations, tools, integrations] = await Promise.all([
      source.listPackages!(),
      source.listAgents?.().catch(() => []) ?? [],
      automationsApi?.list().catch(() => []) ?? [],
      source.listApps?.().catch(() => []) ?? [],
      integrationsApi.list().catch(() => []),
    ]);
    return { list, agents, automations, tools, integrations, integrationsApi, automationsApi };
  }, [source]);
  const { value, error, reload } = useRead(read);
  const way = value ? of.add(value, source, onAgent) : undefined;
  // The automation package the form is open on.
  const [form, setForm] = useState<string | null>(null);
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
    if (busy.current || !way) return;
    if (way === 'form') {
      setForm(p.package);
      return;
    }
    busy.current = true;
    setAdding(keyOf(p));
    setRefused(null);
    try {
      await way(p.package);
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
      {kind === 'agent' && <SaveWarnings of={saved} />}
      <ReadError error={error} onAgain={reload} />
      {value === undefined && !error && <Loading />}
      {rows?.length === 0 && <p className="empty">No packages.</p>}
      {!!rows?.length && (
        <Rows label={label} columns={['Version', ...columns]}>
          {rows.map((p) => {
            const key = keyOf(p);
            const added = of.added(value!, p.package);
            return (
              <Row
                key={key}
                data-package={key}
                icon={icon}
                name={p.title}
                on={!!info && !info.need && keyOf(info.p) === key}
                onSelect={source.packageText && (() => toggle(p))}
                status={
                  needsOf(p.needs).some((n) => n.met !== true) && (
                    <Needs of={needsOf(p.needs)} open={info && keyOf(info.p) === key ? info.need?.title : undefined} onInfo={(n) => toggle(p, n)} />
                  )
                }
                line={p.summary}
                data={[`v${p.version}`, ...data(p)]}
                actions={
                  added ? (
                    <span className="row-added">{['Added', formatWhen(added.when)].filter(Boolean).join(' ')}</span>
                  ) : (
                    way && (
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
        <Facts of={[['Version', `v${info.p.version}`], ...data(info.p).map((d, i): [string, string | undefined] => [columns[i], d])]} />
        <PackageText kind={info.p.kind} name={info.p.package} needs={needsOf(info.p.needs)} read={source.packageText!.bind(source)} />
      </InfoPanel>
    )
  ) : undefined;

  return (
    <>
      <PageFrame {...foot} title={label} current="packages" at={at} main={main} side={side} />
      {form && value?.automationsApi && (
        <NewAutomationDialog
          api={value.automationsApi}
          pkg={form}
          titleOf={(name) => value.automations.find((a) => a.name === name)?.title || nameWords(name)}
          onAdded={() => {
            setForm(null);
            void reload();
          }}
          onClose={() => setForm(null)}
        />
      )}
    </>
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
