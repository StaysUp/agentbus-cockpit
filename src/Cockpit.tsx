import React, { useEffect, useMemo, useRef, useState } from 'react';
import { App } from './App';
import { ConnectScreen } from './components/ConnectScreen';
import {
  checkConnection,
  clearSaved,
  Connection,
  createAuthSession,
  DEFAULT_ADDRESS,
  exchangeSignInCode,
  KEY_REVOKED,
  keyRefused,
  loadSaved,
  normalizeAddress,
  Saved,
  saveConnection,
  saveReplay,
  servedByAgentbus,
  takeSignInCode,
  wantsRecorded,
} from './data/connection';
import { LiveDataSource } from './data/LiveDataSource';
import { probeQueue, TurnsClient } from './data/jobs';
import { sendFailure, splitBack, storedUnsent, storeUnsent, Unsent, UnsentText } from './data/unsent';
import { ReplayDataSource } from './data/ReplayDataSource';
import { loadRecorded } from './data/recorded';
import { Loading } from './components/Notice';

// The sign-in link's code, taken from the address bar once per page load:
// React may run an initializer twice, and the code works only once.
// Its trade is kept too, so an effect React runs twice sends it once.
let pendingCode: { code: string | null } | null = null;
let trade: Promise<{ token: string } | { error: string }> | null = null;
function signInCode(): string | null {
  if (!servedByAgentbus()) return null;
  if (pendingCode === null) pendingCode = { code: takeSignInCode() };
  return pendingCode.code;
}
function tradeOnce(origin: string, code: string) {
  if (trade === null) trade = exchangeSignInCode(origin, code);
  return trade;
}

// For tests: forget the code taken and its trade.
export function resetSignInCode(): void {
  pendingCode = null;
  trade = null;
}

// Chooses the data source: the live client API after a checked connect, or
// the recorded sessions when the address asks for them with ?recorded (for
// development and tests; nothing on screen leads there). The app itself
// never knows which.
//
// Served by agentbus itself, the API is this page's own origin: the sign-in
// link's code connects without the connect screen, and the screen, when it
// shows, offers that address. From the dev server it works as before.
export const Cockpit: React.FC = () => {
  const served = useMemo(() => servedByAgentbus(), []);
  const recorded = useMemo(() => wantsRecorded(), []);
  const code = useMemo(() => (recorded ? null : signInCode()), []);
  const [saved, setSaved] = useState<Saved>(() => {
    if (recorded) {
      saveReplay();
      return { mode: 'replay' };
    }
    return code ? null : loadSaved();
  });
  // A connection kept from earlier in this tab is checked again before use;
  // a sign-in code is traded and checked.
  const [checking, setChecking] = useState(() => saved?.mode === 'live' || code !== null);
  const [error, setError] = useState<string | null>(null);
  const [address, setAddress] = useState(() =>
    saved?.mode === 'live' ? saved.connection.address : served ? window.location.origin : DEFAULT_ADDRESS
  );

  const live = saved?.mode === 'live' && !checking ? saved.connection : null;
  const liveRef = useRef<Connection | null>(live);
  liveRef.current = live;
  useEffect(() => {
    liveRef.current = live;
    return () => {
      liveRef.current = null;
    };
  }, [live]);
  // Whether the service keeps a turn queue: agentbus up and agentbus server
  // do; a runner's own service does not. Read once per connect.
  const [hasQueue, setHasQueue] = useState(false);

  // Each check gets an id. Any mode change (disconnect, a new connect) takes a new id, so the result of an older check is ignored.
  const checkId = useRef(0);
  const startCheck = () => ++checkId.current;
  const cancelChecks = () => {
    checkId.current++;
    setChecking(false);
  };

  // The messages not sent when a sign-in ended (data/unsent.ts). The ref is
  // the truth; the state is what the connect screen shows.
  const [held, showHeld] = useState<Unsent[]>(storedUnsent);
  const heldRef = useRef(held);
  const hold = (list: Unsent[]) => {
    heldRef.current = list;
    storeUnsent(list);
    showHeld(list);
  };
  // Asks the app on screen for its unsent messages. The app sets it.
  const unsent = useRef<() => UnsentText[]>(() => []);
  // Signed in at address: of what was held for it, one text goes back to each
  // box. The rest stays held, and the app offers it.
  const restored = useRef<Unsent[]>([]);
  const giveBack = (address: string) => {
    restored.current = splitBack(heldRef.current.filter((u) => u.address === address)).back;
    letGo(restored.current);
  };
  const letGo = (gone: Unsent[]) => {
    if (gone.length > 0) hold(heldRef.current.filter((u) => !gone.includes(u)));
  };
  // A send was answered, or failed, perhaps once the app was gone: accepted,
  // its message is done; refused, it was not sent.
  const settled = (key: string, err?: unknown) => {
    const u = heldRef.current.find((x) => x.id === key);
    if (!u) return;
    if (err === undefined) return letGo([u]);
    const { maybe, sameKey } = sendFailure(err);
    hold(heldRef.current.map((x) => (x === u ? { ...u, sent: sameKey ? { ...u.sent, maybe } : undefined } : x)));
  };
  // A new session started: what else was for it is for that session.
  const opened = (draft: string, session: string) => {
    if (heldRef.current.some((u) => u.setup?.draft === draft))
      hold(heldRef.current.map((u) => (u.setup?.draft === draft ? { ...u, session, setup: undefined } : u)));
  };

  // One shared unauthorized gate for this live connection: the first 401 (or
  // 403 that ends the sign-in) from the data source or the turn queue ends the session, clears the
  // saved token, and returns to the connect screen once.
  const auth = useMemo(() => {
    if (!live) return null;
    const conn = live;
    return createAuthSession((words) => {
      if (liveRef.current !== conn) return;
      liveRef.current = null;
      cancelChecks();
      hold([...heldRef.current, ...unsent.current().map((u) => ({ ...u, address: conn.address }))]);
      clearSaved();
      setSaved(null);
      setError(words ? keyRefused(words) : KEY_REVOKED);
    });
  }, [live]);

  // The recording, read when the replay is asked for (data/recorded.ts): a
  // production build has none, and never asks.
  const [recording, setRecording] = useState<string | null>(null);
  const replay = saved?.mode === 'replay';
  useEffect(() => {
    if (!replay || recording !== null) return;
    let on = true;
    loadRecorded().then(
      (text) => on && setRecording(text),
      (err) => on && setError((err as Error).message)
    );
    return () => {
      on = false;
    };
  }, [replay, recording]);

  const dataSource = useMemo(() => {
    if (saved?.mode === 'replay') return recording === null ? null : new ReplayDataSource(recording);
    if (live && auth) return new LiveDataSource({ baseUrl: live.address, token: live.token, auth });
    return null;
  }, [saved, live, auth, recording]);
  const queue = useMemo(
    () => (live && auth && hasQueue ? new TurnsClient(live.address, live.token, auth) : undefined),
    [live, auth, hasQueue]
  );

  useEffect(() => {
    if (code === null) return;
    const id = startCheck();
    const origin = window.location.origin;
    tradeOnce(origin, code).then(async (got) => {
      if (id !== checkId.current) return;
      if ('error' in got) {
        setChecking(false);
        setError(got.error);
        return;
      }
      const c: Connection = { address: origin, token: got.token };
      const { problem, queue } = await checkAll(c);
      if (id !== checkId.current) return;
      setHasQueue(queue);
      setChecking(false);
      if (problem) {
        setError(problem);
        return;
      }
      saveConnection(c);
      giveBack(c.address);
      setSaved({ mode: 'live', connection: c });
    });
    return () => {
      if (id === checkId.current) checkId.current++;
    };
    // Once per page load: the code works once.
  }, []);

  useEffect(() => {
    if (saved?.mode !== 'live' || !checking) return;
    const id = startCheck();
    checkAll(saved.connection).then(({ problem, queue }) => {
      if (id !== checkId.current) return;
      setHasQueue(queue);
      setChecking(false);
      if (problem) {
        clearSaved();
        setSaved(null);
        setError(problem);
        return;
      }
      giveBack(saved.connection.address);
    });
    return () => {
      if (id === checkId.current) checkId.current++;
    };
    // Only the first check on load runs here; connect() does its own.
  }, []);

  const connect = async (rawAddress: string, token: string) => {
    const c: Connection = { address: normalizeAddress(rawAddress), token };
    const id = startCheck();
    setChecking(true);
    setError(null);
    const { problem, queue } = await checkAll(c);
    if (id !== checkId.current) return;
    setHasQueue(queue);
    setChecking(false);
    if (problem) {
      setError(problem);
      return;
    }
    saveConnection(c);
    giveBack(c.address);
    setSaved({ mode: 'live', connection: c });
  };

  const disconnect = () => {
    liveRef.current = null;
    cancelChecks();
    clearSaved();
    setSaved(null);
    setError(null);
  };

  // Where the AgentBus card's data comes from: its address, or the recording.
  const label = live ? live.address.replace(/^https?:\/\//, '') : 'Recorded data';

  if (!dataSource && replay && !error) {
    return (
      <div id="app" className="app-loading">
        <Loading />
      </div>
    );
  }

  if (!dataSource) {
    return (
      <ConnectScreen
        address={address}
        onAddressChange={setAddress}
        checking={checking}
        error={error}
        onConnect={connect}
        served={served}
        unsent={held}
        onDismissUnsent={(u) => letGo([u])}
      />
    );
  }

  return (
    <App
      key={live ? `${live.address}\n${live.token}\n${hasQueue}` : 'replay'}
      dataSource={dataSource}
      queue={queue}
      unsent={unsent}
      restored={restored.current}
      onSettled={settled}
      onOpened={opened}
      offered={live ? held.filter((u) => u.address === live.address) : undefined}
      onLetGo={(u) => letGo(heldRef.current.filter((x) => x.id === u.id))}
      sourceLabel={label}
      onDisconnect={disconnect}
      disconnectLabel={live ? 'Disconnect' : 'Connect'}
    />
  );
};

// The service first, then whether it keeps a turn queue. problem is the
// first problem found, or null.
async function checkAll(c: Connection): Promise<{ problem: string | null; queue: boolean }> {
  const problem = await checkConnection(c, window.location.origin);
  if (problem) return { problem, queue: false };
  return { problem: null, queue: await probeQueue(c.address, c.token) };
}

export default Cockpit;
