// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, LIST_REFRESH_MS } from '../App';
import { CockpitEvent, SessionSummary } from '../types';
import { ev, flush, liveReplay, render, untilAdvanced } from './helpers';

afterEach(() => vi.useRealTimers());

const base = [
  ev({ seq: 1, session: 's1', kind: 'session.registered', agent: 'claude', folder: '/w' }),
  ev({ seq: 2, session: 's1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'the prompt' }),
];

// A live source whose GET /sessions is counted. With slowMs, a read is
// answered once slowMs of the test's clock has passed since it began: the
// test calls answer() as it moves the clock (no timer of its own).
function counted(slowMs = 0) {
  const { source } = liveReplay(base);
  const read = source.getSessions;
  let title = 'first';
  const reads = { started: 0 };
  const held: { at: number; go: () => void }[] = [];
  source.getSessions = async () => {
    reads.started++;
    const asked = title;
    if (slowMs > 0) await new Promise<void>((go) => held.push({ at: Date.now(), go }));
    return (await read()).map((s): SessionSummary => ({ ...s, title: asked }));
  };
  const answer = () => {
    for (const h of held.splice(0).filter((h) => (Date.now() - h.at >= slowMs ? (h.go(), false) : true))) held.push(h);
  };
  let emit: (e: CockpitEvent) => void = () => undefined;
  source.subscribe = (cb, onSnapshot) => {
    emit = cb;
    read().then((list) => onSnapshot?.(list));
    return () => undefined;
  };
  return { source, reads, answer, emit: (e: CockpitEvent) => emit(e), retitle: (t: string) => (title = t) };
}

const rowTitle = (c: HTMLElement) => c.querySelector('#sessions .sess .s-tt')?.textContent;

describe('the session list is read again for events, a bounded number of times', () => {
  it('fifty turn.completed in half a second read the list twice at most, and the last read wins', async () => {
    vi.useFakeTimers();
    const s = counted();
    const r = await render(<App dataSource={s.source} />);
    await flush();
    await flush();
    expect(s.reads.started).toBe(0);

    s.retitle('after the burst');
    // As a stream hands them over: one at a time, 10 ms apart.
    for (let i = 0; i < 50; i++) {
      await act(async () => {
        s.emit(ev({ seq: 10 + i, session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1' }));
        await vi.advanceTimersByTimeAsync(10);
      });
    }
    await untilAdvanced(() => rowTitle(r.container) === 'after the burst', 'the list read again', LIST_REFRESH_MS);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIST_REFRESH_MS * 4);
    });
    expect(s.reads.started).toBeLessThanOrEqual(2);
  });

  it('a lone event reads the list at once', async () => {
    vi.useFakeTimers();
    const s = counted();
    const r = await render(<App dataSource={s.source} />);
    await flush();
    await flush();
    s.retitle('renamed');
    await act(async () => s.emit(ev({ seq: 10, session: 's1', kind: 'session.renamed', title: 'renamed' })));
    await flush();
    expect(s.reads.started).toBe(1);
    expect(rowTitle(r.container)).toBe('renamed');
  });

  it('a list slower to read than the events come still shows while they keep coming', async () => {
    vi.useFakeTimers();
    // Each read takes 800 ms; an event comes every 300 ms for six seconds.
    const s = counted(800);
    const r = await render(<App dataSource={s.source} />);
    await flush();
    await flush();
    s.retitle('read during the burst');
    let seq = 10;
    let shown = false;
    for (let t = 0; t < 6000; t += 100) {
      await act(async () => {
        if (t % 300 === 0) s.emit(ev({ seq: seq++, session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1' }));
        await vi.advanceTimersByTimeAsync(100);
        s.answer();
      });
      shown ||= rowTitle(r.container) === 'read during the burst';
    }
    expect(shown).toBe(true);
    // One read at a time, each 800 ms: in six seconds, one starts at 0, 800,
    // … 5600, nine at most. Before, a read started on every event: twenty.
    expect(s.reads.started).toBeLessThanOrEqual(9);
  });
});
