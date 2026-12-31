import React, { useEffect, useState } from 'react';
import { RunnerInfo, SavedAgent, SecretStatus, SubscriptionList } from '../types';
import { ColumnFoot, type FootProps } from './ColumnFoot';
import { PlanUsage, planLine, usageOf } from './PlanUsage';
import { AgentStatus, signInOf } from './SignInDot';
import { FoldButton, NewButton } from './Controls';
import { ConfirmDialog } from './Dialog';
import { EndKeyDialog } from './KeyEnds';
import { CopyButton } from './Icons';
import { Facts, InfoPanel, InfoPart, LongText } from './InfoPanel';
import { HomeLogins } from './HomeLogins';
import { Notice } from './Notice';
import { PageFrame } from './PageFrame';
import { Row, RowAction, Rows } from './Row';
import { agentHome, loginOfAgent } from '../data/agentHome';
import type { ApiKeysApi } from '../data/apiKeys';
import type { ListFeed } from '../data/listEvents';
import { AGENT_MODE_WORD, agentMode } from '../data/agentMode';
import { formatWhen } from '../utils/format';
import { AGENT_HELP, harnessName } from '../words';

// The agents, in one list: the Agents column of the cockpit, and the Agents
// page (/agents), with a column for each value. Both have the same rows, "+ New",
// Edit and Remove. A click picks one on the page only, and shows its detail.

interface AgentsListProps {
  agents: SavedAgent[];
  // The first read of them has not answered.
  reading?: boolean;
  // Picks one, or lets it go when it is the one picked.
  selectedAgentId?: string | null;
  onSelectAgent?: (agentId: string) => void;
  // Given only when the source keeps saved agents. A remove answers with the
  // API's words when it is refused.
  onEditAgent?: (agent: SavedAgent) => void;
  onRemoveAgent?: (agentId: string) => Promise<void>;
  // What ends with a key: an agent's ends with it.
  keyMade?: ApiKeysApi['made'];
  // Says when that changed.
  feed?: ListFeed;
  // The subscriptions control keeps (GET /api/v0/subscriptions), for how
  // much of each agent's plan is left; undefined before
  // the first read, null when the service keeps none.
  subscriptions?: SubscriptionList | null;
  // The secrets control keeps (GET /api/v0/secrets), for the status of an
  // agent on a key. onOpenSignIn opens where the agent's key or login is.
  secrets?: SecretStatus[] | null;
  // The machines and what each reports of its CLIs' own sign-ins, for the
  // status of an agent on a plan, and for which plan readings still count.
  machines?: RunnerInfo[] | null;
  onOpenSignIn?: (agent: SavedAgent) => void;
}

const AgentsList: React.FC<AgentsListProps & { wide?: boolean }> = ({
  agents,
  reading,
  selectedAgentId,
  onSelectAgent,
  onEditAgent,
  onRemoveAgent,
  keyMade,
  feed,
  subscriptions,
  secrets,
  machines,
  onOpenSignIn,
  wide,
}) => {
  // The agent whose Remove asks first, as every remove does; its answer and
  // any refusal show in the confirm.
  const [removing, setRemoving] = useState<SavedAgent | null>(null);
  return (
    <>
      {agents.length === 0 && !reading && <p className="empty agents-empty">No agents yet.</p>}
      {agents.length > 0 && (
        <Rows label="Agents" columns={wide ? ['Mode', 'Access', 'Model', 'Plan'] : undefined}>
          {agents.map((a) => {
            const usage = usageOf(a, subscriptions, machines);
            const plan = usage?.length ? (
              <span className="row-plan">
                <PlanUsage usage={usage} />
              </span>
            ) : undefined;
            return (
              <Row
                key={a.id}
                className="agent"
                data-agent={a.id}
                icon={<span className={`mark ${a.harness}`}>{agentMark(a)}</span>}
                name={a.name}
                status={<AgentStatus agent={a} signIn={signInOf(a, secrets, machines)} onOpen={onOpenSignIn && (() => onOpenSignIn(a))} />}
                line={wide ? roleLine(a) : <span title={roleLine(a) || undefined}>{savedLine(a)}</span>}
                data={wide ? [modeCell(a), accessWord(a), a.model || undefined, plan] : plan ? [plan] : []}
                on={selectedAgentId === a.id}
                onSelect={onSelectAgent && (() => onSelectAgent(a.id))}
                actions={
                  (onEditAgent || onRemoveAgent) && (
                    <>
                      {onEditAgent && <RowAction act="edit" name={a.name} onClick={() => onEditAgent(a)} />}
                      {onRemoveAgent && <RowAction act="remove" name={a.name} onClick={() => setRemoving(a)} />}
                    </>
                  )
                }
              />
            );
          })}
        </Rows>
      )}
      {removing && onRemoveAgent && <RemoveAgentDialog agent={removing} onRemove={onRemoveAgent} made={keyMade} feed={feed} onClose={() => setRemoving(null)} />}
    </>
  );
};

// Its key ends with it, so it says all that ends with that. An agent with no key
// of its own is from a service without them.
const RemoveAgentDialog: React.FC<{ agent: SavedAgent; onRemove: (id: string) => Promise<void>; made?: ApiKeysApi['made']; feed?: ListFeed; onClose: () => void }> = ({
  agent: a,
  onRemove,
  made,
  feed,
  onClose,
}) => {
  const ask = {
    className: 'ag-remove-ask',
    title: `Remove ${a.name}?`,
    line: (
      <>
        <p>
          This removes its key{agentHome(a) === 'agent' && ' and its own home'}, and its sessions take no more turns; their history stays.
        </p>
        <p>This cannot be undone.</p>
      </>
    ),
    action: 'Remove',
    busyAction: 'Removing…',
    onConfirm: () => onRemove(a.id),
    onClose,
  };
  return made && a.key_id ? <EndKeyDialog {...ask} id={a.key_id} made={made} feed={feed} agent /> : <ConfirmDialog {...ask} />;
};

// AgentPane is an agent's detail in the right pane of the Agents page.
const AgentPane: React.FC<{ agent: SavedAgent; onClose: () => void; unconfirmed?: boolean } & Pick<AgentsListProps, 'subscriptions' | 'secrets' | 'machines' | 'onOpenSignIn'>> = ({
  agent: a,
  onClose,
  unconfirmed,
  subscriptions,
  secrets,
  machines,
  onOpenSignIn,
}) => {
  const now = new Date();
  const plan = usageOf(a, subscriptions, machines, now) ?? [];
  return (
    <InfoPanel
      title={a.name}
      status={<AgentStatus agent={a} signIn={signInOf(a, secrets, machines)} onOpen={onOpenSignIn && (() => onOpenSignIn(a))} />}
      onClose={onClose}
    >
      <Facts
        of={[
          ['Tool', harnessName(a.harness)],
          ['Mode', AGENT_MODE_WORD[agentMode(a) ?? '']],
          ['Access', accessWord(a)],
          ['Model', a.model],
          ['Plan', plan.map((p) => <div key={p.window}>{planLine(p, now)}</div>)],
          ['Setup', setupLine(a)],
          ['Package', a.from && `${a.from.package} v${a.from.version}`],
          ['Its key', a.key_id && <code>{a.key_id}</code>],
          ['Made', formatWhen(a.created)],
          ['Changed', formatWhen(a.updated)],
          [
            'Id',
            <>
              <code>{a.id}</code> <CopyButton text={a.id} />
            </>,
          ],
        ]}
      />
      {loginOfAgent(a) === 'home' && <HomeLogins agent={a} machines={machines} unconfirmed={unconfirmed} />}
      {a.description?.trim() && (
        <InfoPart title="Instructions">
          <LongText text={a.description} />
        </InfoPart>
      )}
    </InfoPanel>
  );
};

type AgentsProps = Omit<AgentsListProps, 'selectedAgentId' | 'onSelectAgent'> & { foot: FootProps; onAddAgent?: () => void };

// The Agents column of the cockpit and the map. The foot stays put while the
// list above it scrolls: the one foot nav and the AgentBus card, the same here
// and on every page (ColumnFoot).
export const AgentsColumn: React.FC<AgentsProps> = ({ foot, onAddAgent, ...list }) => {
  const [folded, setFolded] = useState(false);
  return (
    <aside id="agents" className={folded ? 'folded' : undefined}>
      <header className="colhead">
        <FoldButton folded={folded} name="agents" onToggle={() => setFolded((f) => !f)} />
        <div className="colhead-title">Agents</div>
        {onAddAgent && <NewButton className="add-agent" label="New agent" onClick={onAddAgent} />}
      </header>
      <div className="colbody">
        <AgentsList {...list} />
      </div>
      <ColumnFoot {...foot} current="cockpit" />
    </aside>
  );
};

// The Agents page (/agents).
const atHash = () => window.location.hash.slice(1) || null;

export const AgentsPage: React.FC<AgentsProps & { machinesError?: string | null }> = ({ foot, onAddAgent, machinesError, ...list }) => {
  // An agent may be opened by its address, /agents#<id>, as an agent's key does.
  // The address follows what is picked, and the page follows the address.
  const [picked, setPicked] = useState<string | null>(atHash);
  useEffect(() => {
    const onHash = () => setPicked(atHash());
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, []);
  const pick = (id: string | null) => {
    setPicked(id);
    window.history.replaceState(null, '', `${window.location.pathname}${id ? `#${id}` : ''}`);
  };
  const shown = list.agents.find((a) => a.id === picked);
  return (
    <PageFrame
      {...foot}
      title="Agents"
      current="agents"
      action={onAddAgent && <NewButton className="add-agent" label="New agent" onClick={onAddAgent} />}
      main={
        <>
          {machinesError && <Notice kind="error" role="alert">{machinesError}</Notice>}
          <AgentsList {...list} wide selectedAgentId={picked} onSelectAgent={(id) => pick(picked === id ? null : id)} />
        </>
      }
      side={shown && <AgentPane key={shown.id} {...list} agent={shown} onClose={() => pick(null)} unconfirmed={machinesError != null} />}
    />
  );
};

// The letter on an agent's mark: its harness's, else its name's first.
function agentMark(a: SavedAgent): string {
  if (a.harness === 'claude') return 'C';
  if (a.harness === 'codex') return 'X';
  return a.name.charAt(0).toUpperCase();
}

const ACCESS_WORDS: Record<string, string> = { subscription: 'Subscription', openrouter: 'OpenRouter', api: 'API key' };
const accessWord = (a: SavedAgent) => ACCESS_WORDS[a.access] ?? a.access;

// A saved agent's mode, access and model, such as "Copy · subscription · haiku".
const savedLine = (a: SavedAgent) => [modeWord(a), accessWord(a), a.model].filter(Boolean).join(' · ');

// Its mode, then its box where that says something: in a copy the box always stays.
const boxWord = (a: SavedAgent) => (agentMode(a) === 'copy' ? undefined : a.box === 'none' ? 'no box' : a.box === 'asker' ? 'box as whoever asks it' : undefined);
const modeParts = (a: SavedAgent) => [AGENT_MODE_WORD[agentMode(a) ?? ''], boxWord(a)];
const modeWord = (a: SavedAgent) => modeParts(a).filter(Boolean).join(', ');

// The same with what its box means on hover. The column would cut a long one off, so
// the box has its own line there.
const modeCell = (a: SavedAgent) => {
  const [mode, box] = modeParts(a);
  if (!box || (a.mode && a.box === 'none')) return modeWord(a);
  return (
    <span title={boxHelp(a)}>
      {mode},<br />
      {box}
    </span>
  );
};
const boxHelp = (a: SavedAgent) => (a.box ? AGENT_HELP.boxes[a.box] : undefined);

// What an agent has that a new one does not get, in one line, for its page: the
// person's own setup, and its box. Nothing for any other.
const setupLine = (a: SavedAgent) => {
  const line = [agentHome(a) === 'person' && 'uses your own setup', boxWord(a)].filter(Boolean).join(', ');
  return line && <span title={boxWord(a) && boxHelp(a)}>{line[0].toUpperCase() + line.slice(1)}</span>;
};

// A saved agent's role in one line: the first of its description, which holds
// the whole of its instructions.
function roleLine(a: SavedAgent): string {
  return (a.description ?? '').trim().split('\n')[0].trim();
}
