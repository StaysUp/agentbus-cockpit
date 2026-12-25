import React, { useState } from 'react';
import { RunnerInfo, SavedAgent, SecretStatus, SubscriptionList } from '../types';
import { ColumnFoot } from './ColumnFoot';
import { PlanUsage, usageOf } from './PlanUsage';
import { SignInDot, signInOf } from './SignInDot';
import { Button, FoldButton, NewButton } from './Controls';
import { ConfirmDialog } from './Dialog';
import { ModeIcon } from './Icons';
import { agentHome } from '../data/agentHome';
import { agentMode, MODE_WORD } from '../data/agentMode';

interface AgentsColumnProps {
  agents: SavedAgent[];
  selectedAgentId: string | null;
  onSelectAgent: (agentId: string) => void;
  sourceLabel?: string;
  // The live stream: true while it is up, false while it reconnects,
  // undefined for a source with no stream (recorded data): no dot then.
  streamUp?: boolean;
  onDisconnect?: () => void;
  disconnectLabel?: string;
  // Given only when the source keeps saved agents: "+ Agent" opens the form,
  // and a saved agent's row can be edited and removed. A remove answers
  // with the API's words when it is refused.
  onAddAgent?: () => void;
  onEditAgent?: (agent: SavedAgent) => void;
  onRemoveAgent?: (agentId: string) => Promise<void>;
  // Removing an agent removes its own home too (data/lifecycle.ts).
  removesHome?: boolean;
  // Given only when the source serves apps (GET /api/v0/tools): opens the Apps page.
  onApps?: () => void;
  // Given only when the source keeps settings: opens the Settings page.
  onMachines?: () => void;
  onSecrets?: () => void;
  onSettings?: () => void;
  // The service's build, from GET /api/v0/version, shown on the AgentBus card.
  version?: string;
  // The subscriptions control keeps (GET /api/v0/subscriptions), for how
  // much of each agent's plan is left; undefined before
  // the first read, null when the service keeps none.
  subscriptions?: SubscriptionList | null;
  // The secrets control keeps (GET /api/v0/secrets), for the dot of an agent
  // on a key. onOpenSignIn opens where the agent's key or login is.
  secrets?: SecretStatus[] | null;
  // The machines and what each reports of its CLIs' own sign-ins, for the
  // dot of an agent on a plan, and for which plan readings still count.
  machines?: RunnerInfo[] | null;
  onOpenSignIn?: (agent: SavedAgent) => void;
}

// The Agents column: the saved agents, in the order the service lists them,
// each with its access and model. A session is a list of turns and each turn
// names its own agent, so no session is listed under an agent here: the
// Sessions column lists them all. Selecting an agent marks it for "+ Session".
export const AgentsColumn: React.FC<AgentsColumnProps> = ({
  agents,
  selectedAgentId,
  onSelectAgent,
  sourceLabel = '',
  streamUp,
  onDisconnect,
  disconnectLabel = 'Disconnect',
  onAddAgent,
  onEditAgent,
  onRemoveAgent,
  removesHome,
  onApps,
  onMachines,
  onSecrets,
  onSettings,
  version,
  subscriptions,
  secrets,
  machines,
  onOpenSignIn,
}) => {
  // The agent whose Remove asks first, as every remove does; its answer and
  // any refusal show in the confirm.
  const [removing, setRemoving] = useState<SavedAgent | null>(null);
  const [folded, setFolded] = useState(false);

  return (
    <aside id="agents" className={folded ? 'folded' : undefined}>
      <header className="colhead">
        <FoldButton folded={folded} name="agents" onToggle={() => setFolded((f) => !f)} />
        <div className="colhead-title">Agents</div>
        {onAddAgent && <NewButton className="add-agent" label="Add agent" onClick={onAddAgent} />}
      </header>
      <div className="colbody">
        {agents.length === 0 && (
          <p className="empty agents-empty">No agents yet.</p>
        )}
        {agents.map((a) => {
          const isSelected = selectedAgentId === a.id;
          const body = (
            <>
              <span className={`mark ${a.harness}`}>
                {agentMark(a)}
                <SignInDot signIn={signInOf(a, secrets, machines)} onOpen={onOpenSignIn && (() => onOpenSignIn(a))} />
              </span>
              <span className="ag-t">
                <b>
                  <span className="ag-name">{a.name}</span>
                  {agentMode(a) && <ModeIcon mode={agentMode(a)!} label={MODE_WORD[agentMode(a)!]} title={modeTitle(a)} />}
                </b>
                <span className="q-l">{savedLine(a)}</span>
                <PlanUsage usage={usageOf(a, subscriptions, machines)} />
                {a.ready !== undefined && (
                  <span className={`ag-ready cs-status ${a.ready ? 'ok' : 'warn'}`}>{a.ready ? 'ready' : a.why || 'not ready'}</span>
                )}
              </span>
            </>
          );
          const canChange = !!(onEditAgent || onRemoveAgent);
          // The selected saved agent's row carries Edit and Remove, so it is
          // not a button itself.
          if (isSelected && canChange) {
            return (
              <div key={a.id} className="side-chat agent pick on" data-agent={a.id}>
                {body}
                <span className="ag-act">
                  {onEditAgent && (
                    <Button kind="quiet" small className="ag-edit" onClick={() => onEditAgent(a)}>
                      Edit
                    </Button>
                  )}
                  {onRemoveAgent && (
                    <Button kind="quiet" small className="ag-remove" onClick={() => setRemoving(a)}>
                      Remove
                    </Button>
                  )}
                </span>
              </div>
            );
          }
          return (
            <button
              key={a.id}
              className={`side-chat agent pick${isSelected ? ' on' : ''}`}
              data-agent={a.id}
              onClick={() => onSelectAgent(a.id)}
            >
              {body}
            </button>
          );
        })}
      </div>
      {removing && onRemoveAgent && (
        <ConfirmDialog
          className="ag-remove-ask"
          title={`Remove ${removing.name}?`}
          line={
            removesHome && agentHome(removing) === 'agent'
              ? 'Its sessions stay. Its own home is removed from every machine. You can add the agent again.'
              : 'Its sessions stay. You can add the agent again.'
          }
          action="Remove"
          busyAction="Removing…"
          onConfirm={() => onRemoveAgent(removing.id)}
          onClose={() => setRemoving(null)}
        />
      )}

      {/* The foot stays put while the list above it scrolls: the one foot nav
          and the AgentBus card, the same here and on every page (ColumnFoot).
          On the cockpit the Cockpit row is left out — you are on it. */}
      <ColumnFoot
        current="cockpit"
        onApps={onApps}
        onMachines={onMachines}
        onSecrets={onSecrets}
        onSettings={onSettings}
        version={version}
        sourceLabel={sourceLabel}
        streamUp={streamUp}
        onDisconnect={onDisconnect}
        disconnectLabel={disconnectLabel}
      />
    </aside>
  );
};

// The letter on an agent's mark: its harness's, else its name's first.
function agentMark(a: SavedAgent): string {
  if (a.harness === 'claude') return 'C';
  if (a.harness === 'codex') return 'X';
  return a.name.charAt(0).toUpperCase();
}

// A saved agent's access and model, in a few words, such as "subscription · haiku".
function savedLine(a: SavedAgent): string {
  const access = a.access === 'subscription' ? 'subscription' : a.access === 'openrouter' ? 'OpenRouter' : a.access;
  return a.model ? `${access} · ${a.model}` : access;
}

// The hover of an agent's mode icon: the mode and its role, such as
// "Copy · Builds features"; the mode alone when it has no role.
export function modeTitle(a: SavedAgent): string {
  const mode = agentMode(a);
  return [mode && MODE_WORD[mode], roleLine(a)].filter(Boolean).join(' · ');
}

// A saved agent's role: its description on one line.
export function roleLine(a: SavedAgent): string {
  return (a.description ?? '').replace(/\s+/g, ' ').trim();
}
