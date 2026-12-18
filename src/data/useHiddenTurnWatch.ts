import { useEffect, useRef } from 'react';
import { DataSource, SessionSummary } from '../types';
import { isUnauthorized } from './connection';
import { noteAttention } from '../utils/tabAttention';

// How often a hidden tab reads the session list, to see a turn end.
export const HIDDEN_POLL_MS = 10_000;

const RUNNING = new Set(['submitted', 'working', 'waiting-for-approval']);
const ENDED = new Set(['completed', 'failed', 'canceled']);

// A tab hidden for a while gives its event stream back (useTabShown), so it no
// longer hears run.ended. While `active` (the stream is off), this reads the
// session list now and then, a short request that holds no connection, and
// counts in the tab title each session whose latest turn went from running to
// ended since the last read, or whose turn count grew while it ended (a short
// turn that began and ended between two reads). The baseline is what the
// stream last showed (`known`), so a turn that ends between the stream going
// off and the first read is counted; with nothing known, the first read only
// fills the baseline.
export function useHiddenTurnWatch(dataSource: DataSource, active: boolean, known: SessionSummary[] | null = null): void {
  const knownRef = useRef(known);
  knownRef.current = known;
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const last = new Map<string, { state: string; turns: number }>();
    for (const k of knownRef.current ?? []) if (k.state) last.set(k.id, { state: k.state, turns: k.turns });
    let first = last.size === 0;
    let reading = false;
    let id: ReturnType<typeof setInterval> | null = null;
    // One read at a time, so an older answer cannot arrive after a newer one.
    const read = async () => {
      if (reading || !alive) return;
      reading = true;
      try {
        const rows = await dataSource.getSessions();
        if (!alive) return;
        for (const r of rows) {
          const before = last.get(r.id);
          if (!first && before && r.state && ENDED.has(r.state) && (RUNNING.has(before.state) || r.turns > before.turns)) {
            noteAttention();
          }
          if (r.state) last.set(r.id, { state: r.state, turns: r.turns });
        }
        first = false;
      } catch (err) {
        if (isUnauthorized(err)) {
          alive = false;
          if (id) clearInterval(id);
        }
        // Any other error: the next read tries again.
      } finally {
        reading = false;
      }
    };
    read();
    if (alive) id = setInterval(read, HIDDEN_POLL_MS);
    return () => {
      alive = false;
      if (id) clearInterval(id);
    };
  }, [dataSource, active]);
}
