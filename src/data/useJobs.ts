import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiOn, ApiTurn, QueueSource } from './jobs';

// How often the turns are read again. The turn list has no stream of its
// own, so it stays live by reading the list every POLL_MS.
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

// Reads the turns every POLL_MS while mounted.
export function useQueue(src: QueueSource | undefined): QueueView | undefined {
  const pollMs = src?.pollMs ?? POLL_MS;
  const [turns, setTurns] = useState<ApiTurn[]>([]);
  const [ons, setOns] = useState<ApiOn[] | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!src) return;
    let active = true;
    let turnsTimer: ReturnType<typeof setTimeout> | null = null;
    let onsTimer: ReturnType<typeof setTimeout> | null = null;
    // The turns and ons serve different views. Each keeps polling even if
    // the other route is slow or fails. Within a route, wait for the read
    // to finish before asking again.
    const readTurns = async () => {
      try {
        const list = await src.listTurns();
        if (!active) return;
        setTurns(list);
        setError(null);
      } catch (err) {
        if (active) setError((err as Error).message);
      } finally {
        if (active) turnsTimer = setTimeout(readTurns, pollMs);
      }
    };
    const readOns = async () => {
      try {
        const list = await src.listOns!();
        if (active) setOns(list);
      } catch {
        // Keep the last ons; their failure does not hide the turn list.
      } finally {
        if (active) onsTimer = setTimeout(readOns, pollMs);
      }
    };
    readTurns();
    if (src.listOns) readOns();
    else setOns(null);
    return () => {
      active = false;
      if (turnsTimer) clearTimeout(turnsTimer);
      if (onsTimer) clearTimeout(onsTimer);
    };
  }, [src, pollMs, tick]);

  return useMemo(() => (src ? queueView(turns, error, refresh, ons) : undefined), [src, turns, error, refresh, ons]);
}
