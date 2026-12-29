import { useMemo, useState } from 'react';
import { isUnauthorized } from './connection';
import { compareApiTime } from './apiTime';
import { ApiTurn, QueueSource } from './jobs';
import { ListFeed, useListRead } from './listEvents';

// How often the turns are read again while no stream says when they change
// (data/listEvents.ts).
export const POLL_MS = 2000;
// How often they are read while events say the rest and a turn waits. The
// service writes no event when what it waits for changes, such as a runner that
// starts to finish its turns first, or stops.
export const QUEUE_SLOW_MS = 60_000;

// The turns of the queue, tied together.
export interface QueueView {
  turns: ApiTurn[];
  // The listed row of one turn, when the last read had it.
  turnOf(session: string, turn: string): ApiTurn | undefined;
  // A session's turns, oldest first.
  ofSession(session: string): ApiTurn[];
  // A listed turn by its id alone (turn ids are unique).
  turnById(turn: string): ApiTurn | undefined;
  // The turns have been read once, or failed to be.
  read?: boolean;
  // The last read's failure, in the API's words; null after a good read.
  error: string | null;
  // Read again now (after a click asked for a turn).
  refresh(): void;
}

// Asked, else started: a queued turn has only asked.
const when = (t: ApiTurn) => t.asked || t.started;
const byAsked = (a: ApiTurn, b: ApiTurn) => compareApiTime(when(a), when(b)) || a.id.localeCompare(b.id);

// Builds the view from one read of the list.
export function queueView(turns: ApiTurn[], error: string | null, refresh: () => void): QueueView {
  const rows = new Map<string, ApiTurn>();
  const byId = new Map<string, ApiTurn>();
  const sessions = new Map<string, ApiTurn[]>();
  const push = <K>(m: Map<K, ApiTurn[]>, k: K, t: ApiTurn) => {
    const list = m.get(k);
    if (list) list.push(t);
    else m.set(k, [t]);
  };
  for (const t of turns) {
    rows.set(`${t.session}/${t.id}`, t);
    byId.set(t.id, t);
    push(sessions, t.session, t);
  }
  for (const l of sessions.values()) l.sort(byAsked);
  return {
    turns,
    turnOf: (session, turn) => rows.get(`${session}/${turn}`),
    ofSession: (s) => sessions.get(s) ?? [],
    turnById: (id) => byId.get(id),
    error,
    refresh,
  };
}

// The turns, read again when the feed says they changed (data/listEvents.ts),
// every POLL_MS while it is polled, and every QUEUE_SLOW_MS while one waits.
export function useQueue(src: QueueSource | undefined, feed?: ListFeed): QueueView | undefined {
  const pollMs = src?.pollMs ?? POLL_MS;
  const [turns, setTurns] = useState<ApiTurn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [turnsRead, setTurnsRead] = useState(false);

  const readTurns = useMemo(
    () =>
      src &&
      (async (wanted: () => boolean) => {
        try {
          const list = await src.listTurns();
          if (!wanted()) return;
          setTurns(list);
          setError(null);
          setTurnsRead(true);
        } catch (err) {
          if (wanted()) setTurnsRead(true);
          // A sign-in that has ended is the connect screen's to say.
          if (wanted() && !isUnauthorized(err)) setError((err as Error).message);
          throw err;
        }
      }),
    [src]
  );
  const slow = !!feed?.stream && turns.some((t) => t.state === 'submitted');
  const refresh = useListRead(feed, 'turns', readTurns, pollMs, true, slow ? QUEUE_SLOW_MS : undefined);

  // A message given to a running turn as a note never runs: its queued turn is
  // over, even where the read came before control marked it so.
  const given = feed?.given;
  const queued = useMemo(
    () => (given?.size ? turns.filter((t) => t.state !== 'submitted' || !t.message || !given.has(t.message)) : turns),
    [turns, given]
  );
  return useMemo(() => (src ? { ...queueView(queued, error, refresh), read: turnsRead } : undefined), [src, queued, error, refresh, turnsRead]);
}
