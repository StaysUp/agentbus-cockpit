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
// The chat's list of the running turn's steps: what each did and how it went.
const steps = (r: { container: HTMLElement }, within = '#convo .tb') =>
  Array.from(r.container.querySelectorAll(`${within} .m-steps li`)).map((li) => [li.querySelector('.k')?.textContent, li.querySelector('.how')?.textContent ?? '']);
// The events with the Bash call's result saying `output`.
const printing = (output: string) => {
  const bash = events.find((e) => e.kind === 'tool.requested' && e.tool_name === 'Bash')!;
  return events.map((e) => (e.kind === 'tool.completed' && e.tool_id === bash.tool_id ? { ...e, tool_output: output, tool_error: false } : e));
};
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

  it('stays on Tool calls when a step is opened before the turn details are in', async () => {
    const rows = recorded.filter((e) => e.turn === TURN);
    const [turn] = buildTurns(rows[0].session, rows);
    const asked = rows.find((e) => e.kind === 'tool.requested')!;
    const r = await render(<RightPanel turn={turn} totalTurns={1} />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent === 'Tools'));
    const selection = { id: asked.id, nonce: 1 };
    await act(async () => r.root.render(<RightPanel turn={{ ...turn, detail: undefined }} totalTurns={1} selection={selection} />));
    await act(async () => r.root.render(<RightPanel turn={turn} totalTurns={1} selection={selection} />));
    expect(text(r, '#d-tabs .tab.on')).toBe('Tools');
    expect(q(r, '#d-body .tcard.sel')).not.toBeNull();
    r.unmount();
  });

  const chatAt = async (rows: CockpitEvent[]) => {
    vi.useFakeTimers();
    at(rows[rows.length - 1], 1000);
    const r = await render(<App dataSource={liveReplay(rows).source} />);
    await flush();
    await flush();
    await flush();
    return r;
  };

  it('leaves the one open step to the live line, and lists only the finished ones', async () => {
    const r = await chatAt(events.slice(0, cut - 1));
    expect(steps(r)).toEqual([['Read', '']]);
    r.unmount();
  });

  it('shows the first line of a script for a step with no target', async () => {
    const codex = recorded.filter((e) => e.turn === 't_e70c27064a2477aa');
    const asked = codex.find((e) => e.kind === 'tool.requested')!;
    // Cut while the model is asked again, after the script's result.
    const done = codex.findIndex((e) => e.kind === 'tool.completed');
    const r = await chatAt(codex.slice(0, done + 1));
    const step = q(r, '#convo .tb .m-steps code')!;
    const script = asked.tool_input as string;
    expect(step.textContent).toBe(script.trim().split('\n')[0]);
    expect(step.getAttribute('title')).toBe(script);
    r.unmount();
  });

  it('keeps the whole path on hover when the shown one is cut', async () => {
    vi.useFakeTimers();
    const rows = events.slice(0, cut);
    at(rows[rows.length - 1], 1000);
    // The service's turn row can come without a folder.
    const base = new ReplayDataSource(jsonl(rows));
    const { source } = liveReplay(rows, {
      getTurns: async (id) => {
        const list = await base.getTurns(id);
        return { ...list, turns: list.turns.map((t) => ({ ...t, folder: undefined })) };
      },
    });
    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();
    await flush();
    const whole = rows.find((e) => e.kind === 'tool.requested' && e.tool_name === 'Read')!.tool_input as { file_path: string };
    const inChat = q(r, '#convo .tb .m-steps code')!;
    expect(inChat.textContent).toBe('…/projA/hello.py');
    expect(inChat.getAttribute('title')).toBe(whole.file_path);
    await click(q(r, '#convo .tb'));
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent === 'Tools'));
    expect(q(r, '#d-body .tcard .t')!.getAttribute('title')).toBe(whole.file_path);
    expect(q(r, '#d-body .tcard .t')!.textContent).toBe(whole.file_path);
    r.unmount();
  });

  it('shows the first lines a command printed, and no lines of a file', async () => {
    const r = await chatAt(printing('one\ntwo\nthree\nfour\nfive\n'));
    const [read, , run] = Array.from(r.container.querySelectorAll('#convo .tb .m-steps li'));
    expect(run.querySelector('.out')!.textContent).toBe('one\ntwo\nthree\n+2 lines');
    const described = run.querySelector('button')!.getAttribute('aria-describedby')!;
    expect(r.container.querySelector(`[id="${described}"]`)).toBe(run.querySelector('.out'));
    expect(read.querySelector('.out')).toBeNull();
    r.unmount();
  });

  it('shows nothing under a command that printed nothing', async () => {
    const r = await chatAt(printing('(Bash completed with no output)'));
    expect(q(r, '#convo .tb .m-steps .out')).toBeNull();
    r.unmount();
  });

  it('opens a step whole on the Tool calls tab', async () => {
    const r = await chatAt(printing('one\ntwo\nthree\nfour\nfive\n'));
    await click(q(r, '#convo .tb .m-steps li:nth-child(3) button'));
    await flush();
    expect(q(r, '#d-tabs .tab.on')!.textContent).toContain('Tool');
    expect(q(r, '#d-body .tcard.sel[data-tool="Bash"] .tcard-open')!.textContent).toContain('five');
    r.unmount();
  });

  it('says in a few words why a step failed', async () => {
    const rows = events.slice(0, cut).map((e) =>
      e.kind === 'tool.completed' ? { ...e, tool_error: true, tool_output: 'File does not exist. Note: your current working directory is /a/b.' } : e
    );
    const r = await chatAt(rows);
    expect(steps(r)[0]).toEqual(['Read', 'failed · File does not exist']);
    r.unmount();
  });

  it('has the region that announces steps in place before the first one', async () => {
    const first = events.findIndex((e) => e.kind === 'tool.requested');
    const r = await chatAt(events.slice(0, first + 1));
    expect(text(r, '#convo .tb [aria-live="polite"]')).toBe('');
    r.unmount();
  });

  it('lists the last five steps of a long turn and counts the earlier ones', async () => {
    const asked = events.find((e) => e.kind === 'tool.requested' && e.tool_name === 'Read')!;
    const done = events.find((e) => e.kind === 'tool.completed' && e.tool_id === asked.tool_id)!;
    const more = [1, 2, 3, 4, 5, 6].flatMap((i) =>
      // Each copy reads its own file, so the test can tell which steps are shown.
      [asked, done].map((e) => ({ ...e, id: `${e.id}_${i}`, tool_id: `${e.tool_id}_${i}`, ...(e === asked && { tool_input: { file_path: `f${i}.py` } }) }))
    );
    const rows = events.slice(0, cut);
    rows.splice(rows.indexOf(done) + 1, 0, ...more);
    // Numbered again, so the copies stay where they were put.
    const r = await chatAt(rows.map((e, i) => ({ ...e, seq: i + 1 })));
    // Seven reads, one edit, one run: nine steps. The older four fold away.
    const shown = Array.from(r.container.querySelectorAll('#convo .tb [aria-live="polite"] code'), (c) => c.textContent);
    expect(shown).toHaveLength(5);
    expect(shown.slice(0, 3)).toEqual(['f4.py', 'f5.py', 'f6.py']);
    expect(steps(r, '#convo .tb [aria-live="polite"]').map(([label]) => label)).toEqual(['Read', 'Read', 'Read', 'Edit', 'Run']);
    expect(q(r, '#convo .tb [aria-live="polite"] .m-fold')).toBeNull();
    expect(text(r, '#convo .tb .m-fold summary')).toBe('4 earlier steps');
    expect(steps(r, '#convo .tb .m-fold')).toHaveLength(4);
    expect(steps(r)).toHaveLength(9);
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
    // Two tools are open, so the list says which.
    expect(steps(r)).toEqual([['Read', ''], ['Edit', 'running'], ['Run', 'running']]);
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
    // The steps stay, folded under the reply's place.
    expect(text(r, '#convo .tb .m-fold summary')).toBe('3 steps');
    expect(q(r, '#convo .tb .m-fold')!.hasAttribute('open')).toBe(false);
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
