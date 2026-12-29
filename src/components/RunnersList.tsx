import { useEffect, useMemo, useState } from 'react';
import { ListFeed, ListName, useListRead } from '../data/listEvents';
import { PendingMachine, RunnerInfo, RunnersRead } from '../types';

// How often the list is read while the stream that says it changed is down
// (data/listEvents.ts); and how often while the Machines page is shown, so a
// machine that runs agentbus join shows up while the person waits to approve it.
export const RUNNERS_POLL_MS = 30_000;
export const RUNNERS_PAGE_POLL_MS = 3_000;
// How often it is read while events say the rest. The service writes no event
// when a report goes stale on a machine that still asks for work, or when a
// machine's turns at once change: the Machines page shows those within this.
// The Agents page also needs this for home probes. Other pages read it at
// this pace while a listed machine is offline: the
// service looks for silent machines now and then, so one that is back between
// two looks gets neither runner.gone nor runner.back.
export const RUNNERS_SLOW_MS = 60_000;

const LISTS: readonly ListName[] = ['runners'];
const PAGE_LISTS: readonly ListName[] = ['runners', 'busy'];

// What useRunners holds: undefined before the first read, null from a source
// with no such route, else the list; the machines waiting for
// approval; the last read's error; and a read now, after a decision.
export interface RunnersState {
  runners: RunnerInfo[] | null | undefined;
  error: string | null;
  pending?: PendingMachine[];
  reload?: () => void;
}

// useRunners reads the runners, then again when the feed says they changed. No
// load (a source without the route) reads nothing. A load may answer the
// runners alone, or with the machines waiting. page: the Machines page is
// shown. The Machines page and agents with their own homes both need a
// fresh read on return from the terminal, and when a probe can go stale.
export function useRunners(load?: () => Promise<RunnerInfo[] | RunnersRead | null>, feed?: ListFeed, page = false, watchHomes = false): RunnersState {
  const [runners, setRunners] = useState<RunnerInfo[] | null | undefined>(load ? undefined : null);
  const [pending, setPending] = useState<PendingMachine[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!load) setRunners(null);
  }, [load]);
  const read = useMemo(
    () =>
      load &&
      (async (wanted: () => boolean) => {
        try {
          const got = await load();
          if (!wanted()) return;
          const alone = got === null || Array.isArray(got);
          setRunners(alone ? got : got.runners);
          setPending(alone ? [] : got.pending);
          setError(null);
        } catch (e) {
          if (wanted()) setError(e instanceof Error ? e.message : String(e));
          throw e;
        }
      }),
    [load]
  );
  const refresh = page || watchHomes;
  const slow = !!feed?.stream && (refresh || !!runners?.some((r) => !r.online));
  const reload = useListRead(
    feed,
    page ? PAGE_LISTS : LISTS,
    read,
    page ? RUNNERS_PAGE_POLL_MS : RUNNERS_POLL_MS,
    true,
    slow ? RUNNERS_SLOW_MS : undefined
  );
  useEffect(() => {
    if (!refresh) return;
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [refresh, reload]);
  return { runners, error, pending, reload };
}
