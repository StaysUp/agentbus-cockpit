import React, { useState } from 'react';
import { Button } from './Controls';
import { UnsentCards } from './UnsentCards';
import { Notice, WithCode } from './Notice';
import { usesRemoteHttp } from '../data/connection';
import { Unsent } from '../data/unsent';
import { PRODUCT } from '../words';
import { useMedia } from '../columns';

// The brand kit's lockups, served from public/. The dark one is the
// transparent cut, so it sits on the page's own dark background.
export const DARK_QUERY = '(prefers-color-scheme: dark)';
const LOCKUP = `${import.meta.env.BASE_URL}lockup.svg`;
const LOCKUP_DARK = `${import.meta.env.BASE_URL}lockup-dark-transparent.svg`;

interface ConnectScreenProps {
  address: string;
  onAddressChange: (address: string) => void;
  checking: boolean;
  error: string | null;
  // Why the token gets no sign-in. The person may then use it as it is (keepKey).
  cannot?: string | null;
  onConnect: (address: string, token: string, keepKey?: boolean) => void;
  // Served by agentbus itself: say how to get a sign-in link.
  served?: boolean;
  // The messages not sent when the last sign-in ended (data/unsent.ts).
  unsent?: Unsent[];
  onDismissUnsent?: (u: Unsent) => void;
}

export const ConnectScreen: React.FC<ConnectScreenProps> = ({
  address,
  onAddressChange,
  checking,
  error,
  cannot,
  onConnect,
  served = false,
  unsent = [],
  onDismissUnsent,
}) => {
  // The token lives only in this field until a check passes.
  const [token, setToken] = useState('');
  const dark = useMedia(DARK_QUERY);
  const remoteHttp = usesRemoteHttp(address);
  return (
    <div id="connect-wrap">
      <form
        className="connect"
        onSubmit={(e) => {
          e.preventDefault();
          if (checking) return;
          onConnect(address, token);
        }}
      >
        <img className="connect-lockup" src={dark ? LOCKUP_DARK : LOCKUP} alt={PRODUCT} />
        <p className="connect-hint">
          {served ? (
            <>
              For a new sign-in link, run <code>agentbus open</code>.
            </>
          ) : (
            <>
              <code>agentbus up</code> prints a sign-in link; <code>agentbus open</code> makes a new one.
            </>
          )}{' '}
          Or paste the token: the file <code>token</code> in the data folder <code>agentbus up</code> printed when it started.
        </p>
        <label>
          <span>{PRODUCT} address</span>
          <input
            name="address"
            type="text"
            value={address}
            onChange={(e) => onAddressChange(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            aria-describedby={remoteHttp ? 'connect-http-warning' : undefined}
          />
        </label>
        {remoteHttp && (
          <Notice kind="warn" id="connect-http-warning" role="status">
            This address uses HTTP. For remote connections, use HTTPS or a trusted tunnel.
          </Notice>
        )}
        <label>
          <span>Token</span>
          <input
            name="token"
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
          />
        </label>
        {error && (
          <Notice kind="error" className="connect-error">
            <WithCode text={error} />
          </Notice>
        )}
        {cannot && (
          <Notice kind="warn" className="connect-cannot">
            <WithCode text={`${cannot} You can use the key itself: this tab then keeps it until you sign out or close the tab.`} />
          </Notice>
        )}
        <div className="connect-actions">
          <Button kind="primary" type="submit" className="connect-go" disabled={checking}>
            {checking ? 'Connecting…' : 'Connect'}
          </Button>
          {cannot && (
            <Button kind="secondary" className="connect-keep" disabled={checking} onClick={() => onConnect(address, token, true)}>
              Use the key itself
            </Button>
          )}
        </div>
      </form>
      {unsent.length > 0 && (
        <section className="connect unsent" aria-label="Not sent">
          <p className="connect-hint">Sign in again in this tab to put back what you typed.</p>
          <UnsentCards list={unsent} detail={(u) => (u.address === address ? undefined : u.address)} onDismiss={onDismissUnsent} />
        </section>
      )}
    </div>
  );
};
