import { useCallback, useMemo, useState } from 'react';
import { ApiOn, ApiTurn, QueueSource } from './jobs';
import { ListFeed, useListRead } from './listEvents';

// How often the turns and the ons are read again from a service whose stream
// does not say when they change (data/listEvents.ts).
export const POLL_MS = 2000;

// The turns of the queue, tied together.
export interface QueueView {
  turns: ApiTurn[];
  // The listed row of one turn, when the last read had it.
  turnOf(session: string, turn: string): ApiTurn | undefined;
  // A session's turns, oldest first.
  ofSession(session: string): ApiTurn[];
  // A listed turn by its id alone (turn ids are unique).
  turnById(turn: string): ApiTurn | undefined;
  // The ons still waiting; null when the service has no list of them, and
  // undefined before the first read.
  ons?: ApiOn[] | null;
  // The last read's failure, in the API's words; null after a good read.
  error: string | null;
  // Read again now (after a click asked for a turn).
  refresh(): void;
}

// Asked, else started: a queued turn has only asked.
const when = (t: ApiTurn) => t.asked || t.started || '';
const byAsked = (a: ApiTurn, b: ApiTurn) => when(a).localeCompare(when(b)) || a.id.localeCompare(b.id);

// Builds the view from one read of the list.
export function queueView(turns: ApiTurn[], error: string | null, refresh: () => void, ons?: ApiOn[] | null): QueueView {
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
    ons,
    error,
    refresh,
  };
}

const EMPTY_TURNS: ApiTurn[] = [];

// The turns and the ons, each read again when the feed says it changed
// (data/listEvents.ts), and every POLL_MS from a service that does not say.
export function useQueue(src: QueueSource | undefined, feed?: ListFeed): QueueView | undefined {
  const pollMs = src?.pollMs ?? POLL_MS;
  const [held, setHeld] = useState<{
    src: QueueSource | undefined;
    turns: ApiTurn[];
    ons: ApiOn[] | null | undefined;
    error: string | null;
  }>({ src, turns: EMPTY_TURNS, ons: undefined, error: null });
  const turns = held.src === src ? held.turns : EMPTY_TURNS;
  const ons = held.src === src ? held.ons : undefined;
  const error = held.src === src ? held.error : null;

  const readTurns = useMemo(
    () =>
      src &&
      (async (wanted: () => boolean) => {
        try {
          const list = await src.listTurns();
          if (!wanted()) return;
          setHeld((cur) => ({
            src,
            turns: list,
            ons: cur.src === src ? cur.ons : undefined,
            error: null,
          }));
        } catch (err) {
          if (wanted()) {
            const msg = (err as Error).message;
            setHeld((cur) => ({
              src,
              turns: cur.src === src ? cur.turns : EMPTY_TURNS,
              ons: cur.src === src ? cur.ons : undefined,
              error: msg,
            }));
          }
          throw err;
        }
      }),
    [src]
  );
  // A failed read of the ons keeps the last ones and shows no error.
  const readOns = useMemo(
    () =>
      src &&
      (async (wanted: () => boolean) => {
        const list = src.listOns ? await src.listOns() : null;
        if (!wanted()) return;
        setHeld((cur) => ({
          src,
          turns: cur.src === src ? cur.turns : EMPTY_TURNS,
          ons: list,
          error: cur.src === src ? cur.error : null,
        }));
      }),
    [src]
  );
  const turnsNow = useListRead(feed, 'turns', readTurns, pollMs);
  const onsNow = useListRead(feed, 'ons', readOns, pollMs);
  const refresh = useCallback(() => {
    turnsNow();
    onsNow();
  }, [turnsNow, onsNow]);

  // A message given to a running turn as a note never runs: its queued turn is
  // over, even where the read came before control marked it so.
  const given = feed?.given;
  const queued = useMemo(
    () => (given?.size ? turns.filter((t) => t.state !== 'submitted' || !t.message || !given.has(t.message)) : turns),
    [turns, given]
  );
  return useMemo(() => (src ? queueView(queued, error, refresh, ons) : undefined), [src, queued, error, refresh, ons]);
}
