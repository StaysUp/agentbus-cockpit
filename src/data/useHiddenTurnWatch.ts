import { useEffect } from 'react';
import { DataSource } from '../types';
import { noteAttention } from '../utils/tabAttention';

// How often a hidden tab reads the session list, to see a turn end.
export const HIDDEN_POLL_MS = 10_000;

const RUNNING = new Set(['submitted', 'working', 'waiting-for-approval']);
const ENDED = new Set(['completed', 'failed', 'canceled']);

// A tab hidden for a while gives its event stream back (useTabShown), so it no
// longer hears run.ended. While `active` (the stream is off), this reads the
// session list now and then, a short request that holds no connection, and
// counts in the tab title each session whose latest turn went from running to
// ended since the last read. The first read only fills the baseline.
export function useHiddenTurnWatch(dataSource: DataSource, active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const last = new Map<string, string>();
    let first = true;
    let reading = false;
    // One read at a time, so an older answer cannot arrive after a newer one.
    const read = async () => {
      if (reading) return;
      reading = true;
      try {
        const rows = await dataSource.getSessions();
        if (!alive) return;
        for (const r of rows) {
          const before = last.get(r.id);
          if (!first && before && RUNNING.has(before) && r.state && ENDED.has(r.state)) noteAttention();
          if (r.state) last.set(r.id, r.state);
        }
        first = false;
      } catch {
        // The next read tries again.
      } finally {
        reading = false;
      }
    };
    read();
    const id = setInterval(read, HIDDEN_POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [dataSource, active]);
}
