import React, { useState } from 'react';
import { modeOf, SessionDetail, Turn } from '../types';
import { clip, formatDuration, formatTokens, stateLabel, turnStateClass } from '../utils/format';
import { Cost } from './Cost';
import { CopyButton } from './Icons';
import { PanelHead } from './PanelHead';
import { promptLabel } from '../data/notice';
import { folderLabel, sessionFolderRef, useFolders } from '../data/folders';
import { MODE_WORD } from '../data/agentMode';
import { NO_FOLDER, Session } from '../words';
import { Button } from './Controls';
import { earlierTurns } from '../data/turnRows';

interface SessionPanelProps {
  session: SessionDetail;
  // From the session's row: the service's figure plus streamed calls.
  costUsd?: number | null;
  costComplete?: boolean;
  agentName: string;
  // What each part of that name is, on hover (AgentsDialog agentTip).
  agentTip?: string;
  onSelectTurn: (turn: Turn) => void;
  // How many turns the session has. It may hold only its newest ones: older
  // says more are left, and onLoadOlder reads a page more.
  totalTurns?: number;
  older?: boolean;
  onLoadOlder?: () => Promise<void>;
  onClose?: () => void;
}

// The session level: what the whole session cost and used, and its turns.
export const SessionPanel: React.FC<SessionPanelProps> = ({
  session,
  costUsd,
  costComplete,
  agentName,
  agentTip,
  onSelectTurn,
  totalTurns,
  older,
  onLoadOlder,
  onClose,
}) => {
  const turns = session.turnsList;
  const total = totalTurns ?? turns.length;
  const [loading, setLoading] = useState(false);
  const loadOlder = () => {
    if (!onLoadOlder || loading) return;
    setLoading(true);
    onLoadOlder().finally(() => setLoading(false));
  };

  const folder = folderLabel(session.folder, sessionFolderRef(session), useFolders());
  return (
    <section id="right">
      <PanelHead up={[]} onClose={onClose}>
        {Session}
        <span className="ch-sub">
          {total} {total === 1 ? 'turn' : 'turns'}
        </span>
      </PanelHead>

      <div id="d-head">
        <div className="strip first">
          <div>
            <span>Cost</span>
            <b>{costUsd === null || costUsd === undefined ? '—' : <Cost usd={costUsd} complete={costComplete} />}</b>
          </div>
          <div>
            <span>Turns</span>
            <b>{total}</b>
          </div>
          <div>
            <span>Tokens</span>
            <b>{formatTokens(session.usage)}</b>
          </div>
          <div>
            <span>Session</span>
            <b>
              {session.id}
              <CopyButton text={session.id} />
            </b>
          </div>
        </div>
        <div className="kvs sess-kvs">
          <span>Agent</span>
          <span title={agentTip}>{agentName}</span>
          <span>Folder</span>
          <span>{session.noFolder ? NO_FOLDER : folder ? folder : <span className="dim">not known</span>}</span>
          {modeOf(session) !== 'direct' && (
            <>
              <span>Mode</span>
              <span>{MODE_WORD[modeOf(session)]}</span>
            </>
          )}
        </div>
      </div>

      <div id="d-body">
        <div className="sub-h first">Turns</div>
        <div className="grid-scroll">
        <table className="grid events turns">
          <thead>
            <tr>
              <th>#</th>
              <th>Prompt</th>
              <th className="r">Time</th>
              <th className="r">Cost</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {older && (
              // The session's first turns are not read yet: a row says how
              // many, and reads the next page of them.
              <tr className="older">
                <td colSpan={5}>
                  {loading ? (
                    <span className="dim">Loading earlier turns…</span>
                  ) : onLoadOlder ? (
                    <Button kind="link" className="older-load" onClick={loadOlder}>
                      {earlierTurns(turns[0]?.turnNumber)}
                    </Button>
                  ) : (
                    <span className="dim">{earlierTurns(turns[0]?.turnNumber)}</span>
                  )}
                </td>
              </tr>
            )}
            {turns.map((t) => [t, promptLabel(t)] as const).map(([t, prompt]) => (
              <tr key={t.id} className="ev pick" onClick={() => onSelectTurn(t)}>
                <td>
                  <button
                    type="button"
                    className="row-open"
                    aria-label={`Open turn ${t.turnNumber}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectTurn(t);
                    }}
                  >
                    {t.turnNumber}
                  </button>
                </td>
                <td>{prompt.length > 80 ? `${clip(prompt, 80)}…` : prompt}</td>
                <td className="r">{formatDuration(t.durationMs)}</td>
                <td className="r">
                  <Cost usd={t.costUsd} complete={t.costComplete} />
                </td>
                <td className={turnStateClass(t)}>{stateLabel(t)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </section>
  );
};
