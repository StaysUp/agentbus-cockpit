import { useCallback, useEffect, useRef, useState } from 'react';
import { PendingMachine, RunnerInfo, RunnersRead } from '../types';

// How often the list is read again: the online count stays current.
export const RUNNERS_POLL_MS = 30_000;
// How often while the Machines page is shown, so a machine that
// runs agentbus join shows up while the person waits to approve it.
export const RUNNERS_PAGE_POLL_MS = 3_000;

// What useRunners holds: undefined before the first read, null when the
// service has no such route, else the list; the machines waiting for
// approval; the last read's error; and a read now, after a decision.
export interface RunnersState {
  runners: RunnerInfo[] | null | undefined;
  error: string | null;
  pending?: PendingMachine[];
  reload?: () => void;
}

type RunnersSource = { load: () => Promise<RunnerInfo[] | RunnersRead | null> };

// useRunners reads the runners, and again every RUNNERS_POLL_MS (or every
// fast ms when given). No load (a source without the route) reads nothing.
// A load may answer the runners alone, or with the machines waiting.
export function useRunners(load?: RunnersSource['load'], fast?: number): RunnersState {
  const [runners, setRunners] = useState<RunnerInfo[] | null | undefined>(load ? undefined : null);
  const [pending, setPending] = useState<PendingMachine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const reads = useRef<{ source?: RunnersSource; inFlight: boolean; queued: boolean }>({
    inFlight: false,
    queued: false,
  });

  const reload = useCallback(async () => {
    const state = reads.current;
    if (!state.source) return;
    if (state.inFlight) {
      state.queued = true;
      return;
    }

    state.inFlight = true;
    try {
      do {
        state.queued = false;
        const source: RunnersSource | undefined = state.source;
        if (!source) return;
        try {
          const got = await source.load();
          if (state.source !== source) continue;
          if (got === null || Array.isArray(got)) {
            setRunners(got);
            setPending([]);
          } else {
            setRunners(got.runners);
            setPending(got.pending);
          }
          setError(null);
        } catch (e: unknown) {
          if (state.source === source) setError(e instanceof Error ? e.message : String(e));
        }
      } while (state.queued);
    } finally {
      state.inFlight = false;
    }
  }, []);

  // Changing the source invalidates its result. A refresh on the same
  // source lets the current read finish before it starts a follow-up.
  useEffect(() => {
    if (!load) {
      setRunners(null);
      return;
    }
    const state = reads.current;
    state.source = { load };
    void reload();
    return () => {
      state.source = undefined;
      state.queued = false;
    };
  }, [load, reload]);

  const canPoll = !!load;
  useEffect(() => {
    if (!canPoll) return;
    const timer = setInterval(reload, fast ?? RUNNERS_POLL_MS);
    return () => clearInterval(timer);
  }, [canPoll, fast, reload]);

  return { runners, error, pending, reload: load ? reload : undefined };
}
