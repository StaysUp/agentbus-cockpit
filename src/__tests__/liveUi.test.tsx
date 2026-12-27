// @vitest-environment jsdom
// The live status on screen, driven by the real claude turn A recording of
// 2026-11-07 (testdata/live-turns-2026-11-07.jsonl), streamed event by event:
// the session card, the one line in the chat, the panel strip and the Tools tab.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../../testdata/live-turns-2026-11-07.jsonl?raw';
import { App, TURN_END_POLL_MS } from '../App';
import { RightPanel } from '../components/RightPanel';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { buildTurns } from '../data/turns';
import { CockpitEvent, DataSource } from '../types';
import { click, flush, jsonl, liveReplay, openCall, render } from './helpers';

const TURN = 't_b230d16a85658ec2';
const recorded: CockpitEvent[] = raw
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));
const events = recorded.filter((e) => e.turn === TURN);
// Up to and with the Edit and Bash asked for by call 2 (11.25 s in).
const cut = events.findIndex((e) => e.kind === 'tool.requested' && e.tool_name === 'Bash') + 1;

const q = (r: { container: HTMLElement }, sel: string) => r.container.querySelector(sel);
const text = (r: { container: HTMLElement }, sel: string) => q(r, sel)?.textContent ?? null;

// The cockpit's clock, set to the recording's. Its timers are the test's too:
// left real, the once-a-second clock of the live lines (useNow) renders again
// by how fast the machine is, and a slow run may never catch up with it.
const at = (e: CockpitEvent, plusMs = 0) => vi.setSystemTime(Date.parse(e.time) + plusMs);
afterEach(() => {
  vi.useRealTimers();
});

describe('live status on screen', () => {
  // The failed exec returns exit_code 1 in a later exchange, without tool_error.
  it('marks the failed Codex result in Events even though the turn finished', async () => {
    const rows = recorded.filter((e) => e.turn === 't_e70c27064a2477aa');
    const r = await render(<App dataSource={new ReplayDataSource(jsonl(rows))} />);
    await click(q(r, '#convo .tb'));
    const tab = (name: string) => Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent === name);
    await click(tab('Tools'));
    expect(text(r, '#d-body .tab-sum')).toBe('1 tool call · 1 failed');
    expect(text(r, '.tcard.failed[data-tool="exec"] .d')).toContain('exit 1');
    await click(tab('Events'));
    const row = q(r, '[aria-label^="tool.completed"]')!.closest('tr')!;
    expect(row.querySelector('.sm span span')).toMatchObject({ textContent: 'failed', className: 'bad' });
    expect(row.classList.contains('denied')).toBe(true);
    r.unmount();
  });

  it('marks the failed Codex exec in the reply of the model call that asked for it', async () => {
    const rows = recorded.filter((e) => e.turn === 't_e70c27064a2477aa');
    const r = await render(<App dataSource={new ReplayDataSource(jsonl(rows))} />);
    await openCall(r.container);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent === 'Reply'));
    const row = q(r, '.asked [aria-label="Open exec"]')!.closest('tr')!;
    expect(row.querySelector('td:last-child span')).toMatchObject({ textContent: 'failed', className: 'bad' });
    r.unmount();
  });

  it.each([
    ['Codex', 't_e70c27064a2477aa', '1 tool call · 1 failed'],
    ['Codex', 't_54f6f60868721cb6', '2 tool calls'],
    ['Claude', 't_67862f4cf5b6b276', '1 tool call · 1 failed'],
  ])('the Tools summary counts failed calls for %s turn %s', async (_, id, summary) => {
    const rows = recorded.filter((e) => e.turn === id);
    const [turn] = buildTurns(rows[0].session, rows);
    const r = await render(<RightPanel turn={turn} totalTurns={1} />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent === 'Tools'));
    expect(text(r, '#d-body .tab-sum')).toBe(summary);
    r.unmount();
  });

  // AgentBus stopped while a turn ran: nothing more can arrive, so the line
  // must not go on counting as if the agent still worked.
  it('says the connection is lost where a running turn waits, and goes on once it is back', async () => {
    vi.useFakeTimers();
    at(events[cut - 1], 1500);
    let state: ((up: boolean) => void) | undefined;
    const { source, push } = liveReplay(events.slice(0, cut));
    const subscribe = source.subscribe!;
    source.subscribe = (onEvent, onSnapshot, onState) => {
      state = onState;
      return subscribe(onEvent, onSnapshot, onState);
    };
    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();
    await act(async () => state!(true));
    await flush();
    expect(text(r, '#convo .tb .m-live')).toBe('2 tools running · 1s');

    await act(async () => state!(false));
    expect(text(r, '#convo .tb .m-live')).toBe('Disconnected from AgentBus · reconnecting…');
    expect(q(r, '#convo .tb .m-live .spin')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(text(r, '#convo .tb .m-live')).toBe('Disconnected from AgentBus · reconnecting…');

    await act(async () => state!(true));
    await flush();
    expect(text(r, '#convo .tb .m-live')).toBe('2 tools running · 6s');

    // The reply is in and the turn waits for the agent to exit: its line
    // moves to the foot, and says the same.
    for (const e of events.slice(cut)) {
      if (e.kind === 'turn.ended' || q(r, '#convo .tb .tb-live')) break;
      await act(async () => push(e));
      await flush();
    }
    expect(q(r, '#convo .tb .tb-live .spin')).not.toBeNull();
    await act(async () => state!(false));
    expect(text(r, '#convo .tb .tb-live')).toBe('Disconnected from AgentBus · reconnecting…');
    expect(q(r, '#convo .tb .tb-live .spin')).toBeNull();
    r.unmount();
  });

  it('follows a claude turn from its tools to its reply, in one line that never grows', async () => {
    vi.useFakeTimers();
    at(events[cut - 1], 1500);
    const { source, push } = liveReplay(events.slice(0, cut));
    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();
    await flush();

    // The session card: no status block under it (2026-12-09). The running
    // dot carries the state; how long it has run is on its second line; the
    // cost on the title line.
    expect(q(r, '#sessions .s-status')).toBeNull();
    expect(q(r, '#sessions .sess .s-icons .live')).not.toBeNull();
    // Its cost and how long it has run, once, on its line.
    expect(text(r, '#sessions .sess .s-m')).toBe('$0.27 · 12s');
    // The chat: the prompt, then one line where the reply will be. The words
    // the agent put beside its tools are not shown.
    expect(r.container.querySelectorAll('#convo .tb .m-live')).toHaveLength(1);
    expect(text(r, '#convo .tb .m-live')).toBe('2 tools running · 1s');
    expect(q(r, '#convo .tb .m-agent')).toBeNull();
    expect(q(r, '#convo .tb .tb-state')).toBeNull();

    // The panel: the cost with the last call's delta, and a card per tool.
    await click(q(r, '#convo .tb'));
    expect(text(r, '#d-head .cost-live')).toBe('$0.27+$0.04');
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent === 'Tools'));
    const cards = () =>
      Array.from(r.container.querySelectorAll('#d-body .tcard')).map((c) => [
        c.querySelector('.k')!.textContent,
        c.querySelector('.t')!.textContent,
        c.querySelector('.d')!.textContent,
      ]);
    expect(cards()).toEqual([
      ['Read', 'hello.py', 'ok · 0s'],
      ['Edit', 'hello.py', ''],
      ['Run', 'python3 hello.py && sleep 3 && ls', ''],
    ]);
    expect(r.container.querySelectorAll('#d-body .tcard.running')).toHaveLength(2);
    expect(text(r, '#d-body .tab-sum')).toBe('3 tool calls');
    expect(Array.from(r.container.querySelectorAll('#d-body .tcard .tdiff div')).map((d) => d.textContent)).toEqual([
      '- "hello " + name',
      '+ "hi " + name',
    ]);
    expect(text(r, '#d-body .tgroup-t')).toBe('2 tools from call 2 · 1s · they finish together');

    // Both results come back with call 3: the line moves on, the cards end together.
    const rest = events.slice(cut);
    const pushUntil = async (pred: (e: CockpitEvent) => boolean) => {
      while (rest.length && !pred(rest[0])) {
        at(rest[0]);
        await act(async () => push(rest.shift()!));
      }
      at(rest[0], 2000);
      await act(async () => push(rest.shift()!));
      await flush();
    };
    await pushUntil((e) => e.kind === 'model.requested');
    expect(text(r, '#convo .tb .m-live')).toBe('waiting on the model · call 3 · 2s');
    expect(cards().map((c) => c[2])).toEqual(['ok · 0s', 'ok', 'ok']);
    expect(text(r, '#d-body .tgroup-t')).toBe('2 tools from call 2 · 3s');

    // The last reply: it replaces the line.
    await pushUntil((e) => e.kind === 'turn.completed');
    expect(q(r, '#convo .tb .m-live')).toBeNull();
    expect(text(r, '#convo .tb .m-agent')).toContain('hi world');
    expect(text(r, '#d-head .cost-live')).toBe('$0.28+$0.01');

    // The agent exits: the card is back to cost and time, nothing ticks.
    await pushUntil((e) => e.kind === 'run.ended');
    await flush();
    expect(q(r, '#sessions .s-status')).toBeNull();
    expect(text(r, '#sessions .sess .s-m')).toMatch(/^\$0\.28 · /);
    expect(q(r, '#d-head .cost-live .plus')).toBeNull();
    r.unmount();
  });

  // The service holds a turn at running until its job has ended, a moment
  // after run.ended, and no event says so. The cockpit reads the turn
  // until the service says it ended, then shows it finished.
  it('a turn whose reply is in reads finished once its job has ended, with no event after run.ended', async () => {
    vi.useFakeTimers();
    let jobEnded = false;
    const reads: string[] = [];
    const extra: Partial<DataSource> = {
      getTurns: async (id) => {
        const list = await live.replay().getTurns(id);
        return jobEnded ? list : { ...list, turns: list.turns.map((t) => ({ ...t, state: 'working', endedAt: undefined })) };
      },
      queuedTurn: async (_session, turn) => {
        reads.push(turn);
        return { ended: jobEnded, failed: false };
      },
    };
    const live = liveReplay(events.slice(0, cut), extra);
    const r = await render(<App dataSource={live.source} />);
    await flush();
    for (const e of events.slice(cut)) await act(async () => live.push(e));
    await flush();
    await flush();
    expect(text(r, '#convo .tb .tb-state')).toBe('finishing');

    // While the job runs, the turn is read alone and stays finishing.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TURN_END_POLL_MS + 100);
    });
    expect(reads).toContain(TURN);
    expect(text(r, '#convo .tb .tb-state')).toBe('finishing');

    // The job ends: the next read sees it, and the list read after it shows finished.
    jobEnded = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TURN_END_POLL_MS + 100);
    });
    await flush();
    expect(q(r, '#convo .tb .tb-state')).toBeNull();
    expect(text(r, '#convo .tb .m-agent')).toContain('hi world');

    // Nothing runs now: the reads stop.
    const n = reads.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * TURN_END_POLL_MS);
    });
    expect(reads).toHaveLength(n);
    r.unmount();
  });

  it('recorded data has no live status: a turn without its end shows as it is', async () => {
    const r = await render(<App dataSource={new ReplayDataSource(jsonl(events.slice(0, cut)))} />);
    await flush();
    await flush();
    expect(q(r, '#convo .m-live')).toBeNull();
    expect(q(r, '#sessions .s-status')).toBeNull();
    expect(text(r, '#convo .tb .tb-state')).toBe('working');
    r.unmount();
  });
});
