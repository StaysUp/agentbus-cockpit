import React from 'react';
import { Button } from './Controls';
import { PRODUCT } from '../words';
import { FootNav } from './FootNav';
import type { Nav, Page } from '../page';

// What every page hands its foot, the same everywhere.
export interface FootProps {
  nav: Nav;
  // The AgentBus card: its build, the live dot, where the data comes from, and
  // Sign out.
  version?: string;
  sourceLabel?: string;
  streamUp?: boolean;
  onDisconnect?: () => Promise<void> | void;
  disconnectLabel?: string;
}

// ColumnFoot is the left column's foot, the same on the cockpit and on every
// page: the one foot nav (FootNav) then the AgentBus card — its name and build,
// a live dot, where the data comes from, and Sign out. One component in one
// container, so the foot is identical everywhere; only which nav row is
// marked current changes. It stays put while the list above it scrolls.
export const ColumnFoot: React.FC<FootProps & { current: Page }> = ({
  current,
  nav,
  version,
  sourceLabel = '',
  streamUp,
  onDisconnect,
  disconnectLabel = 'Sign out',
}) => (
  <div className="brand-foot">
    <FootNav
      current={current}
      nav={nav}
      version={version}
    />
    <div className="bus-card">
      <span className="bc-row">
        <b className="brand">
          {PRODUCT.endsWith('Bus') ? (
            <>
              {PRODUCT.slice(0, -3)}
              <span className="bm-bus">Bus</span>
            </>
          ) : (
            PRODUCT
          )}
          {version && " "}
          {version && (
            <span className="bc-v" title="its build">
              {version}
            </span>
          )}
        </b>
      </span>
      <span className="bc-a gw">
        {streamUp !== undefined && (
          <i
            className={`live${streamUp ? '' : ' down'}`}
            title={streamUp ? 'Live' : 'Reconnecting'}
            aria-label={streamUp ? 'Live' : 'Reconnecting'}
          />
        )}
        {streamUp === false ? (
          // The stream is down: say so in words, not by the dot alone. The
          // address stays on hover.
          <span className="bc-addr bc-down" role="status" title={sourceLabel}>
            Disconnected · reconnecting…
          </span>
        ) : (
          <span className="bc-addr">{sourceLabel}</span>
        )}
        {onDisconnect && (
          <Button kind="link" className="disconnect" onClick={() => void onDisconnect()}>
            {disconnectLabel}
          </Button>
        )}
      </span>
    </div>
  </div>
);
