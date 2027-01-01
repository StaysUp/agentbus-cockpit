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
const recorded: CockpitEvent[] = raw.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const turnEvents = recorded.filter((e) => e.turn === TURN);
const SESSION = turnEvents[0].session;
// The turn as a read sent while it ran answers it: up to the Bash call, with no end.
const RUNNING = turnEvents.slice(0, turnEvents.findIndex((e) => e.kind === 'tool.requested' && e.tool_name === 'Bash') + 1);

afterEach(() => {
  vi.useRealTimers();
});

// The App on the recording, its session in the background, with the stream's
// snapshots and the session's reads in the test's hands.
async function setup(hold: { list?: Promise<void>; turn?: (n: number) => Promise<TurnDetail['events']> }) {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(turnEvents[turnEvents.length - 1].time) + 2000);
  let snap!: (rows: SessionSummary[]) => void;
  const live = liveReplay(recorded, {
    subscribe: (_e, onSnapshot) => {
      snap = (rows) => onSnapshot?.(rows);
      return () => {};
    },
  });
  const base = live.source;
  const reads = { lists: 0, turns: 0 };
  const source = {
    ...base,
    getTurns: async (id: string): Promise<TurnList> => {
      const list = await base.getTurns(id);
      if (id !== SESSION) return list;
      reads.lists++;
      await hold.list;
      return { ...list, turns: list.turns.map((t) => ({ ...t, state: 'working', endedAt: undefined })) };
    },
    getTurn: async (s: string, t: string) => {
      const d = (await base.getTurn(s, t))!;
      if (s !== SESSION) return d;
      const n = ++reads.turns;
      return { ...d, events: hold.turn ? await hold.turn(n) : RUNNING };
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
  return { r, snapshot, card, reads };
}

it.each(['turn list', 'turn read'] as const)('a %s that answers after a newer snapshot does not set the ended turn running again', async (late) => {
  let open!: () => void;
  const held = new Promise<void>((resolve) => (open = resolve));
  const { r, snapshot, card, reads } = await setup(late === 'turn list' ? { list: held } : { turn: () => held.then(() => RUNNING) });
  await snapshot(true);
  await until(() => (late === 'turn list' ? reads.lists : reads.turns) === 1, `the ${late}`);
  // The tab comes back: the new snapshot says the turn has ended.
  await snapshot(false);
  await act(async () => open());
  await flushTurns();
  expect(card()).toMatch(/ · just now$/);
  r.unmount();
});

it('a newer snapshot reads the running turn again while the older read still waits, and keeps its answer', async () => {
  const opens: (() => void)[] = [];
  // The older read answers with the turn as the store had it a minute earlier.
  const STALE = RUNNING.map((e) => ({ ...e, id: `${e.id}-stale`, time: new Date(Date.parse(e.time) - 60_000).toISOString() }));
  const { r, snapshot, card, reads } = await setup({
    turn: (n) => new Promise((resolve) => opens.push(() => resolve(n === 1 ? STALE : RUNNING))),
  });
  await snapshot(true);
  await until(() => reads.turns === 1, 'the first turn read');
  // The tab comes back with the turn still running: it is read again.
  await snapshot(true);
  await flushTurns();
  expect(reads.turns).toBe(2);
  await act(async () => opens[1]());
  await flushTurns();
  const fresh = card();
  expect(fresh).toMatch(/ · 20s$/);
  await act(async () => opens[0]());
  await flushTurns();
  expect(card()).toBe(fresh);
  r.unmount();
});
