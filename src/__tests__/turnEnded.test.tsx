// @vitest-environment jsdom
// The turn panel's Context tab reads again when its turn's data moves. turn.ended
// says a turn's job is over and carries no session of its own, so it is matched by
// its job_session or by its turn. A turn found settled with no event of it (the end
// poll, a gap in the stream) counts too.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, TURN_END_POLL_MS } from '../App';
import { CockpitEvent, SessionContext, TurnContext } from '../types';
import { click, ev, flush, liveReplay, render, unmountAll } from './helpers';

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

const running = [
  ev({ seq: 1, session: 'c1', kind: 'session.registered', agent: 'claude', folder: '/w' }),
  ev({ seq: 2, session: 'c1', kind: 'run.started', turn: 'T1', hold: 'h1' }),
  ev({ seq: 3, session: 'c1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'edit a.txt' }),
  ev({ seq: 4, session: 'c1', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
];
const finished = [
  ...running,
  ev({ seq: 5, session: 'c1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'done' }),
  ev({ seq: 6, session: 'c1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
];

// turn.ended as the framework records it (event/event.go, TurnEnded): keyed on
// its turn, with no session field; job_session names the session control gave
// the turn's job.
function turnEnded(seq: number, turn: string, fields: Record<string, unknown> = { job_session: 'c1' }): CockpitEvent {
  const { session: _none, ...e } = ev({ seq, kind: 'turn.ended', turn, state: 'completed', ...fields });
  return e as CockpitEvent;
}

// The app with T1's Context tab open. settled: what the service says of T1, which
// the events alone do not.
async function open(events: CockpitEvent[], extra: Parameters<typeof liveReplay>[1] = {}) {
  const settled = { v: false };
  const getTurnContext = vi.fn(async () => ({ session: 'c1', turn: 'T1', calls: 0, context_tokens: 0, cache_read_tokens: 0, fresh_tokens: 0, output_tokens: 0 }) as unknown as TurnContext);
  const lr = liveReplay(events, { getTurnContext, getSessionContext: async () => ({ session: 'c1', turns: 0, peak_context_tokens: 0, cache_read_tokens: 0, fresh_tokens: 0, output_tokens: 0, growth: [], next_before: null }) as unknown as SessionContext, ...extra });
  const source: typeof lr.source = {
    ...lr.source,
    getTurns: async (id: string) => {
      const list = await lr.replay().getTurns(id);
      return settled.v ? { ...list, seq: (list.seq ?? 0) + 1, turns: list.turns.map((t) => ({ ...t, state: 'completed' as const })) } : list;
    },
  };
  const { container: c } = await render(<App dataSource={source} />);
  await flush();
  await flush();
  await click(c.querySelector('#convo .tb'));
  await flush();
  await click([...c.querySelectorAll('#d-tabs .tab')].find((t) => t.textContent === 'Context'));
  await flush();
  const push = async (e: CockpitEvent) => {
    await act(async () => lr.push(e));
    await flush();
    await flush();
  };
  const reads = () => getTurnContext.mock.calls.length;
  expect(reads()).toBeGreaterThan(0);
  return { c, push, reads, settled };
}

describe('turn.ended, which carries no session', () => {
  it('is matched to the shown session by its job_session', async () => {
    const { push, reads } = await open(finished);
    const before = reads();
    const e = turnEnded(7, 'T1');
    expect('session' in e).toBe(false);
    await push(e);
    expect(reads()).toBe(before + 1);
  });

  it('with no job_session, is matched by its turn when that turn is shown', async () => {
    const { push, reads } = await open(finished);
    const before = reads();
    await push(turnEnded(7, 'T1', {}));
    expect(reads()).toBe(before + 1);
  });

  it("another session's turn.ended reads nothing", async () => {
    const { push, reads } = await open(finished);
    const before = reads();
    await push(turnEnded(7, 'X1', { job_session: 'c2' }));
    await push(turnEnded(8, 'X2', {}));
    expect(reads()).toBe(before);
  });
});

describe('the Context tab reads again', () => {
  it('when the run closes with no turn.completed, as a stop or a failure does', async () => {
    const { push, reads } = await open(finished);
    const before = reads();
    await push(ev({ seq: 7, session: 'c1', kind: 'run.ended', hold: 'h1' }));
    expect(reads()).toBe(before + 1);
  });

  it('when the end poll sees the turn settle (no event says so)', async () => {
    vi.useFakeTimers();
    const settledRef = { v: false };
    const queuedTurn = vi.fn(async () => ({ ended: settledRef.v, failed: false, working: false }));
    const { reads, settled } = await open(running, { queuedTurn });
    const before = reads();
    settled.v = settledRef.v = true;
    await act(async () => void (await vi.advanceTimersByTimeAsync(TURN_END_POLL_MS + 100)));
    await flush();
    expect(reads()).toBeGreaterThan(before);
  });

  it('when an events.dropped refresh finds the turn settled', async () => {
    const { push, reads, settled } = await open(running);
    const before = reads();
    settled.v = true;
    await push(ev({ seq: 5, session: 'c1', kind: 'events.dropped', sessions: ['c1'] }));
    expect(reads()).toBeGreaterThan(before);
  });
});
