import React from 'react';
import { LiveStatus } from '../data/liveStatus';

// Stands where a running turn's line does while the stream is down. What the
// turn does now cannot be known, so nothing turns and no time counts.
export const DisconnectedLine: React.FC<{ className?: string }> = ({ className }) => (
  <span className={`live-line down${className ? ` ${className}` : ''}`} role="status">
    <span className="live-text">Disconnected from AgentBus · reconnecting…</span>
  </span>
);

// One status line: a turning spinner while something runs, else a mark for
// how the turn ended. Used on the session card and in the chat.
export const LiveLine: React.FC<{ status: LiveStatus; className?: string }> = ({ status, className }) => {
  const cls = status.running ? 'run' : status.state === 'failed' ? 'bad' : 'dim';
  const mark = status.state === 'completed' ? '✓' : status.state === 'failed' ? '✕' : status.state === 'canceled' ? '■' : null;
  return (
    <span className={`live-line ${cls}${className ? ` ${className}` : ''}`} data-state={status.state}>
      {status.running ? <i className="spin run-spin" aria-hidden /> : mark ? <b className="mark">{mark}</b> : null}
      <span className="live-text" title={status.line}>
        {status.line}
      </span>
    </span>
  );
};
