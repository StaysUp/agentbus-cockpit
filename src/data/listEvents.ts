// The lists the cockpit reads again when an event says they changed, in place
// of a timer (agentbus-notes plans/DESIGN_cockpit_events.md, slice 2).
//
// One table (listsOf) maps an event's kind to the lists it changes. The app
// hands every streamed event to the feed (useListFeed), and each list's
// reader (useListRead) reads once for the events that came close together.
// While the stream is down the lists are polled.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CockpitEvent } from '../types';
import { isUnauthorized } from './connection';
import { steerNotes } from './steer';

// turns: GET /turns. sent: where this browser's queued messages and offered notes
// stand, each read by id.
// runners: GET /runners. busy: the turns each machine there runs and has
// waiting, which only the Machines page shows. sessions: GET /sessions, read
// by a timer alone, while the stream that keeps it current is down.
// automations: what the Automations page lists, with when each starts next and
// its runs. run: the steps of a run open there. ends: what ends with a key, and
// the turns that go on, in the confirm that ends one. signins: the cockpit
// sign-ins under each key.
export type ListName = 'turns' | 'sent' | 'runners' | 'busy' | 'sessions' | 'automations' | 'run' | 'ends' | 'signins';
const ALL: readonly ListName[] = ['turns', 'sent', 'runners', 'busy', 'automations', 'run', 'ends', 'signins'];

const LISTS: Readonly<Record<string, readonly ListName[]>> = {
  'turn.asked': ['turns', 'sent', 'busy', 'ends'],
  // A runner has the turn, which reads working from here, before its
  // turn.started.
  'turn.taken': ['turns', 'sent', 'busy', 'ends'],
  'turn.started': ['turns', 'sent', 'busy', 'ends'],
  'turn.ended': ['turns', 'sent', 'busy', 'ends'],
  'on.registered': ['automations', 'ends'],
  'on.removed': ['automations', 'ends'],
  'on.skipped': ['automations'],
  'automation.added': ['automations', 'ends'],
  // What starts one ends with its key, or one above it. A key that may not read
  // the ons hears no on.removed of it.
  'key.revoked': ['automations', 'ends', 'signins'],
  // An agent's own too: it is made with the agent.
  'key.created': ['ends'],
  // A browser signed in, or was signed out. A sign-in that ends with its key has
  // no event of its own.
  'signin.created': ['signins', 'ends'],
  'signin.ended': ['signins', 'ends'],
  'automation.removed': ['automations', 'ends'],
  'automation.run.started': ['automations', 'run'],
  'automation.run.ended': ['automations', 'run'],
  'automation.step.started': ['run'],
  'automation.step.ended': ['run'],
  'runner.enrolled': ['runners'],
  // A machine asked for no work for a minute: the list now reads it offline.
  'runner.gone': ['runners'],
  'runner.reported': ['runners'],
  'runner.removed': ['runners'],
  // A machine ran agentbus join and waits for the person. join.name is the
  // asker's own text, and nothing here shows it.
  'runner.asked': ['runners'],
  // That request ended with no machine joined: refused, withdrawn or expired.
  // An approved one ends with runner.enrolled.
  'runner.declined': ['runners'],
  // A machine asks for work again after runner.gone.
  'runner.back': ['runners'],
  // Events were lost: any list may have changed.
  'events.dropped': ALL,
};

// The lists an event changes.
export function listsOf(e: CockpitEvent): readonly ListName[] {
  // A message the running turn took in as a note: its own turn leaves the
  // queue with no turn.started and no turn.ended. This event says it was given.
  if (e.kind === 'context.added') return steerNotes([e]).length > 0 ? ['turns', 'sent', 'busy', 'ends'] : [];
  const lists = Object.prototype.hasOwnProperty.call(LISTS, e.kind) ? LISTS[e.kind] : [];
  // A step's turn is made after the step started: the run names it from here.
  return e.kind === 'turn.asked' && (e.origin as { kind?: string } | undefined)?.kind === 'automation' ? [...lists, 'run'] : lists;
}

// How long events are gathered before the lists they name are read.
export const SETTLE_MS = 200;
// The longest wait before a failed read is tried again.
const RETRY_MAX_MS = 30_000;
// How often a read of the turns, of their notes, or of the turn that took a
// message may fail in a row before it waits for the next event.
export const READ_TRIES = 5;

export interface ListFeed {
  // The lists are polled: the page on screen wants the stream, and it is not
  // connected. With no stream wanted no list is on screen, and all are read
  // when the stream starts again.
  polled: boolean;
  // The app holds the stream now: the page on screen wants it.
  stream: boolean;
  // The messages a running turn was given as notes, each with that turn, as
  // the stream said (context.added). It is the last word on them: control
  // stores the event before it marks the message delivered, so a read made
  // then may still say pending, or list the message's turn as queued.
  given: ReadonlyMap<string, string>;
  // How many times events may have been missed: the stream started over, came
  // back after a drop, or said some were lost. What was read before the last
  // one may be out of date.
  missed(): number;
  // Calls read when list changed; returns how to stop.
  follow(list: ListName, read: () => void): () => void;
  // One streamed event.
  hear(e: CockpitEvent): void;
  // The stream starts from a snapshot: every list is read once.
  restarted(): void;
  // The stream is up, or it is down (broken, reconnecting or let go). Back
  // after a drop with no snapshot since, every list is read once.
  connected(up: boolean): void;
}

// stream: the page on screen wants the stream. Not in a hidden tab, nor on a
// page with no list.
export function useListFeed(stream: boolean): ListFeed {
  const [up, setUp] = useState(false);
  const [given, setGiven] = useState<ReadonlyMap<string, string>>(new Map());
  const feed = useMemo(() => {
    const readers = new Map<ListName, Set<() => void>>();
    const due = new Set<ListName>();
    let settle: ReturnType<typeof setTimeout> | null = null;
    let behind = false;
    let missed = 0;
    const tell = (names: readonly ListName[]) => {
      if (names.length === 0) return;
      if (names === ALL) missed++;
      for (const n of names) due.add(n);
      settle ??= setTimeout(() => {
        settle = null;
        const now = [...due];
        due.clear();
        // A reader of two of the lists reads once.
        new Set(now.flatMap((n) => [...(readers.get(n) ?? [])])).forEach((read) => read());
      }, SETTLE_MS);
    };
    return {
      missed: () => missed,
      follow(list: ListName, read: () => void) {
        const set = readers.get(list) ?? new Set();
        readers.set(list, set.add(read));
        return () => void set.delete(read);
      },
      hear(e: CockpitEvent) {
        const notes = e.turn ? steerNotes([e]) : [];
        if (notes.length > 0) setGiven((cur) => new Map([...cur, ...notes.map((n) => [n.message, e.turn!] as const)]));
        tell(listsOf(e));
      },
      restarted() {
        behind = false;
        tell(ALL);
      },
      connected(up: boolean) {
        setUp(up);
        if (up && behind) tell(ALL);
        behind = !up;
      },
      stop() {
        if (settle) clearTimeout(settle);
        settle = null;
      },
    };
  }, []);
  useEffect(() => () => feed.stop(), [feed]);
  const polled = stream && !up;
  return useMemo(
    () => ({ polled, stream, given, missed: feed.missed, follow: feed.follow, hear: feed.hear, restarted: feed.restarted, connected: feed.connected }),
    [polled, stream, given, feed]
  );
}

// Keeps one list (or an answer that holds several) current: read runs at once (with atOnce false and a feed that
// is polled, everyMs later), then each time the feed says the list changed,
// and every everyMs too while it is polled. One read runs at a time; a change
// that comes meanwhile is followed by one more read, so the last state wins.
// read gets a check that says whether its answer is still wanted, and throws
// when it failed: it is then tried again, unless the sign-in has ended. slowMs: how often it is read while it
// is not polled, for what changes with no event; absent, only events read it.
// Pass lists as a constant. Returns a function that reads now.
export function useListRead(
  feed: ListFeed | undefined,
  list: ListName | readonly ListName[],
  read: ((wanted: () => boolean) => Promise<void>) | undefined,
  everyMs: number,
  atOnce = true,
  slowMs?: number
): () => void {
  const polled = feed?.polled ?? true;
  const polledRef = useRef(polled);
  polledRef.current = polled;
  const slowRef = useRef(slowMs);
  slowRef.current = slowMs;
  const run = useRef<() => void>(() => {});
  const plan = useRef<() => void>(() => {});
  const follow = feed?.follow;

  useEffect(() => {
    if (!read) return;
    let on = true;
    let reading = false;
    let again = false;
    let failed = 0;
    let begun = false;
    let ended = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const next = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!on || reading || ended) return;
      if (polledRef.current) timer = setTimeout(go, everyMs);
      else if (!begun) void go();
      else if (failed > 0) timer = setTimeout(go, Math.min(everyMs * 2 ** (failed - 1), RETRY_MAX_MS));
      else if (slowRef.current) timer = setTimeout(go, slowRef.current);
    };
    const go = async () => {
      if (ended) return;
      if (reading) {
        again = true;
        return;
      }
      reading = begun = true;
      again = false;
      try {
        await read(() => on);
        failed = 0;
      } catch (err) {
        failed++;
        ended = isUnauthorized(err);
      }
      reading = false;
      if (on && again) void go();
      else next();
    };
    run.current = () => void go();
    plan.current = next;
    const unfollow = (typeof list === 'string' ? [list] : list).map((l) => follow?.(l, run.current));
    if (atOnce) void go();
    else next();
    return () => {
      on = false;
      if (timer) clearTimeout(timer);
      unfollow.forEach((stop) => stop?.());
      run.current = plan.current = () => {};
    };
  }, [follow, list, read, everyMs, atOnce]);

  // The timer starts or stops as the feed changes over. It starts a whole
  // everyMs away, so a short drop of the stream polls nothing.
  useEffect(() => plan.current(), [polled, slowMs]);

  return useCallback(() => run.current(), []);
}
