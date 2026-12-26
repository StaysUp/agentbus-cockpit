// @vitest-environment jsdom
// A live turn read begun before the stream's latest snapshot is older than
// that snapshot: its answer must not bring back a turn the snapshot says has
// ended, and must not hold up the read the new snapshot starts.
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import raw from '../../testdata/live-turns-2026-11-07.jsonl?raw';
import { App } from '../App';
import { CockpitEvent, SessionSummary, TurnDetail, TurnList } from '../types';
import { flush, flushTurns, liveReplay, render, shownSession, until } from './helpers';

const TURN = 't_b230d16a85658ec2';
const recorded: CockpitEvent[] = raw
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));
const turnEvents = recorded.filter((e) => e.turn === TURN);
const SESSION = turnEvents[0].session;
// The turn as a read sent while it ran answers it: up to the Bash call, with no end.
const RUNNING = turnEvents.slice(0, turnEvents.findIndex((e) => e.kind === 'tool.requested' && e.tool_name === 'Bash') + 1);

const gate = <T,>() => {
  let open!: (v: T) => void;
  const shut = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { shut, open };
};

afterEach(() => {
  vi.useRealTimers();
});

// The App on the recording, with the stream's snapshots in the test's hands.
// The session of TURN is in the background: another session is shown.
async function setup(reads: {
  getTurns?: (list: TurnList) => Promise<TurnList>;
  getTurn?: (detail: TurnDetail) => Promise<TurnDetail>;
}) {
  // The clock stands still a moment after the turn's end, so "just now" and
  // how long the turn has run do not depend on how fast the test runs.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse(turnEvents[turnEvents.length - 1].time) + 2000);
  let snap!: (rows: SessionSummary[]) => void;
  const live = liveReplay(recorded, {
    subscribe: (_onEvent, onSnapshot) => {
      snap = (rows) => onSnapshot?.(rows);
      return () => {};
    },
  });
  const base = live.source;
  const turnReads: string[] = [];
  const source = {
    ...base,
    getTurns: async (id: string) => {
      const list = await base.getTurns(id);
      if (id !== SESSION || !reads.getTurns) return list;
      return reads.getTurns(list);
    },
    getTurn: async (s: string, t: string) => {
      const d = await base.getTurn(s, t);
      if (s !== SESSION) return d;
      turnReads.push(t);
      return reads.getTurn ? reads.getTurn({ ...d!, events: RUNNING }) : { ...d!, events: RUNNING };
    },
  };
  const r = await render(<App dataSource={source} />);
  const rows = await live.replay().getSessions();
  // A snapshot: the session's turn runs (open), or has just ended.
  const snapshot = async (open: boolean) => {
    const last = new Date().toISOString();
    await act(async () => snap(rows.map((row) => (row.id === SESSION ? { ...row, open, last } : { ...row, open: false }))));
    await flush();
  };
  await snapshot(false);
  await until(() => !!shownSession(r.container), 'a session shown');
  expect(shownSession(r.container)).not.toBe(SESSION);
  const card = () => r.container.querySelector(`#sessions [data-session="${SESSION}"] .s-m`)?.textContent ?? '';
  return { r, snapshot, card, turnReads };
}

const working = (list: TurnList): TurnList => ({ ...list, turns: list.turns.map((t) => ({ ...t, state: 'working', endedAt: undefined })) });

it('a turn read that answers after a newer snapshot does not set the ended turn running again', async () => {
  const held = gate<void>();
  const { r, snapshot, card, turnReads } = await setup({
    getTurns: async (list) => working(list),
    getTurn: async (d) => {
      await held.shut;
      return d;
    },
  });
  await snapshot(true);
  await until(() => turnReads.length === 1, 'the running turn read');
  // The tab comes back: the new snapshot says the turn has ended.
  await snapshot(false);
  expect(card()).toMatch(/ · just now$/);
  await act(async () => held.open());
  await flushTurns();
  expect(card()).toMatch(/ · just now$/);
  r.unmount();
});

it('a turn list that answers after a newer snapshot reads no turn', async () => {
  const held = gate<void>();
  let listed = 0;
  const { r, snapshot, card, turnReads } = await setup({
    getTurns: async (list) => {
      listed++;
      await held.shut;
      return working(list);
    },
  });
  await snapshot(true);
  await until(() => listed === 1, 'the open session read');
  await snapshot(false);
  await act(async () => held.open());
  await flushTurns();
  expect(turnReads).toEqual([]);
  expect(card()).toMatch(/ · just now$/);
  r.unmount();
});

// The same turn as a read from before the snapshot answers it: the store's
// events of that time, the turn started a minute earlier.
const STALE = RUNNING.map((e) => ({ ...e, id: `${e.id}-stale`, time: new Date(Date.parse(e.time) - 60_000).toISOString() }));

it('a newer snapshot reads the running turn again while the older read still waits, and keeps its answer', async () => {
  const first = gate<void>();
  const second = gate<void>();
  const { r, snapshot, card, turnReads } = await setup({
    getTurns: async (list) => working(list),
    getTurn: async (d) => {
      if (turnReads.length > 1) {
        await second.shut;
        return d;
      }
      await first.shut;
      return { ...d, events: STALE };
    },
  });
  await snapshot(true);
  await until(() => turnReads.length === 1, 'the first turn read');
  // The tab comes back with the turn still running: it is read again.
  await snapshot(true);
  await flushTurns();
  expect(turnReads).toHaveLength(2);
  await act(async () => second.open());
  await flushTurns();
  const fresh = card();
  expect(fresh).toMatch(/ · 20s$/);
  // The older read answers last, a minute behind: the card keeps the newer answer.
  await act(async () => first.open());
  await flushTurns();
  expect(card()).toBe(fresh);
  expect(turnReads).toHaveLength(2);
  r.unmount();
});
