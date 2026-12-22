// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import rawSessions from '../../testdata/sessions-v0.jsonl?raw';
import { RightPanel } from '../components/RightPanel';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { callGroups } from '../data/turns';
import { toolInputSummary } from '../utils/format';
import { click, ev, jsonl, openSession, render, useSelection } from './helpers';

// A path from testdata/sessions-v0.jsonl: a Claude Code scratchpad on macOS.
const DIR = '/private/tmp/claude-501/-Users-test-Sites-agentbus/63d2ec21-7c6e-4476-86d0-83fe1e490ac8/scratchpad/recordings/work';

describe('toolInputSummary', () => {
  it('a long path keeps its file name, cut from the front at a folder', () => {
    const s = toolInputSummary({ file_path: `${DIR}/calc_test.go`, content: 'package calc\n' }, 80);
    expect(s.length).toBeLessThanOrEqual(80);
    expect(s).toBe('…/63d2ec21-7c6e-4476-86d0-83fe1e490ac8/scratchpad/recordings/work/calc_test.go ');
  });
  it('an edit of a long path keeps its file name and "(edit)"', () => {
    const s = toolInputSummary({ file_path: `${DIR}/calc.go`, old_string: 'a', new_string: 'b' }, 80);
    expect(s.length).toBeLessThanOrEqual(80);
    expect(s).toBe('…/63d2ec21-7c6e-4476-86d0-83fe1e490ac8/scratchpad/recordings/work/calc.go (edit)');
  });
  it('a file name longer than the room is cut from the front too', () => {
    const name = `${'x'.repeat(100)}.go`;
    const s = toolInputSummary({ file_path: `/a/${name}` }, 80);
    expect(s.length).toBeLessThanOrEqual(80);
    expect(s.endsWith('x.go ')).toBe(true);
    expect(s.startsWith('…')).toBe(true);
  });
  it('a path that fits reads as it did', () => {
    expect(toolInputSummary({ file_path: '/repo/src/a.ts' }, 80)).toBe('/repo/src/a.ts ');
    expect(toolInputSummary({ file_path: '/repo/src/a.ts', new_string: 'x' }, 80)).toBe('/repo/src/a.ts (edit)');
  });
  it('a command keeps its start, as before', () => {
    const cmd = `cd ${DIR} && go test ./...`;
    expect(toolInputSummary({ command: cmd }, 80)).toBe(cmd.slice(0, 80));
    expect(toolInputSummary('x'.repeat(100), 80)).toBe('x'.repeat(80));
  });
  it('with no limit, nothing is cut', () => {
    expect(toolInputSummary({ file_path: `${DIR}/calc.go` })).toBe(`${DIR}/calc.go `);
  });
});

describe('the Events list', () => {
  it('a Write in a long folder shows its file name', async () => {
    const src = new ReplayDataSource(
      jsonl([
        ev({ kind: 'turn.started', session: 's1', exchange: 'x1', text: 'write a test' }),
        ev({ kind: 'model.requested', session: 's1', exchange: 'x1', model: 'm' }),
        ev({ kind: 'model.responded', session: 's1', exchange: 'x1', status: 200, stop_reason: 'tool_use' }),
        ev({ kind: 'tool.requested', session: 's1', exchange: 'x1', tool_id: 't1', tool_name: 'Write', tool_input: { file_path: `${DIR}/calc_test.go`, content: 'package calc\n' } }),
      ])
    );
    const turn = (await openSession(src, 's1'))!.turnsList[0];
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return <RightPanel turn={turn} totalTurns={1} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent!.startsWith('Events')));
    const row = Array.from(r.container.querySelectorAll('#d-body td.sm')).find((td) => td.textContent!.startsWith('Write'))!;
    expect(row.textContent).toContain('calc_test.go');
    r.unmount();
  });
});

// The recorded file predates the folder field. The session still knows the
// scratchpad the commands cd into, and the one-line summaries use it.
describe('a recorded turn with no folder of its own', () => {
  it('shows the command and the file, not the cd into the session folder', async () => {
    const session = (await openSession(new ReplayDataSource(rawSessions), 'rec-tools'))!;
    const turn = session.turnsList[0];
    expect(turn.folder).toBeUndefined();
    expect(session.folder).toBe(DIR);
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return (
        <RightPanel turn={turn} session={session} totalTurns={session.turnsList.length} selection={sel} onSelectEvent={setSel} />
      );
    };
    const r = await render(<Harness />);

    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Tools'));
    const cards = Array.from(r.container.querySelectorAll('#d-body .tcard')).map((c) => [
      c.querySelector('.k')!.textContent,
      c.querySelector('.t')!.textContent,
    ]);
    expect(cards).toEqual([
      ['Run', 'ls -la && cat calc.go && echo ---- && (cat calc_test.go 2>/dev/null || echo "no calc_test.go") && echo ---- && cat go.mod'],
      ['Edit', 'calc.go'],
      ['Write', 'calc_test.go'],
      ['Run', 'go test -v ./... 2>&1; echo "exit: $?"'],
    ]);

    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Events'));
    const bash = Array.from(r.container.querySelectorAll('#d-body td.sm'))
      .map((td) => td.textContent!)
      .filter((t) => t.startsWith('Bash'));
    expect(bash).toEqual([
      'Bash ls -la && cat calc.go && echo ---- && (cat calc_test.go 2>/dev/null || echo "no ',
      'Bash go test -v ./... 2>&1; echo "exit: $?"',
    ]);
    for (const line of bash) expect(line).not.toContain('cd /private/tmp');

    r.unmount();
  });

  it('keeps a cd into some other directory', async () => {
    const src = new ReplayDataSource(
      jsonl([
        ev({ kind: 'turn.started', session: 's1', exchange: 'x1', text: 'build' }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x1',
          tool_id: 't1',
          tool_name: 'Edit',
          tool_input: { file_path: `${DIR}/calc.go`, old_string: 'a', new_string: 'b' },
        }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x1',
          tool_id: 't2',
          tool_name: 'Bash',
          tool_input: { command: 'cd /tmp/other && make' },
        }),
      ])
    );
    const session = (await openSession(src, 's1'))!;
    expect(session.folder).toBe(DIR);
    const turn = session.turnsList[0];
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return <RightPanel turn={turn} session={session} totalTurns={1} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Tools'));
    const run = Array.from(r.container.querySelectorAll('#d-body .tcard')).find((c) => c.querySelector('.k')!.textContent === 'Run')!;
    expect(run.querySelector('.t')!.textContent).toBe('cd /tmp/other && make');
    r.unmount();
  });

  it('keeps a cd into an AgentBus copy when that copy is only the session folder', async () => {
    const copy = '/tmp/agentbus-copies/ws_0123456789abcdef';
    const command = `cd ${copy} && make`;
    const src = new ReplayDataSource(
      jsonl([
        ev({ kind: 'turn.started', session: 's1', exchange: 'x1', text: 'build' }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x1',
          tool_id: 't1',
          tool_name: 'Bash',
          tool_input: { command },
        }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x1',
          tool_id: 't2',
          tool_name: 'Edit',
          tool_input: { file_path: `${copy}/Makefile`, old_string: 'a', new_string: 'b' },
        }),
      ])
    );
    const session = (await openSession(src, 's1'))!;
    const turn = session.turnsList[0];
    expect(turn.folder).toBeUndefined();
    expect(session.folder).toBe(copy);
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return <RightPanel turn={turn} session={session} totalTurns={1} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Tools'));
    const run = Array.from(r.container.querySelectorAll('#d-body .tcard')).find((c) => c.querySelector('.k')!.textContent === 'Run')!;
    expect(run.querySelector('.t')!.textContent).toBe(command);
    const edit = Array.from(r.container.querySelectorAll('#d-body .tcard')).find((c) => c.querySelector('.k')!.textContent === 'Edit')!;
    expect(edit.querySelector('.t')!.textContent).toBe(`${copy}/Makefile`);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Events'));
    const bash = Array.from(r.container.querySelectorAll('#d-body td.sm')).find((td) => td.textContent!.startsWith('Bash'))!;
    expect(bash.textContent).toBe(`Bash ${command}`);
    r.unmount();
  });

  it('does not shorten an earlier turn by a later turn folder', async () => {
    const src = new ReplayDataSource(
      jsonl([
        ev({ kind: 'turn.started', session: 's1', exchange: 'x1', text: 'look at the other repo', agent: 'claude' }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x1',
          tool_id: 't1',
          tool_name: 'Bash',
          tool_input: { command: 'cd /repo-b && git log' },
        }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x1',
          tool_id: 't2',
          tool_name: 'Edit',
          tool_input: { file_path: '/repo-b/a.go', old_string: 'a', new_string: 'b' },
        }),
        ev({ kind: 'turn.completed', session: 's1', exchange: 'x1' }),
        ev({ kind: 'turn.started', session: 's1', exchange: 'x2', text: 'continue', agent: 'claude', folder: '/repo-b' }),
        ev({ kind: 'turn.completed', session: 's1', exchange: 'x2' }),
      ])
    );
    const session = (await openSession(src, 's1'))!;
    const turn = session.turnsList[0];
    expect(turn.folder).toBeUndefined();
    expect(session.folder).toBe('/repo-b');
    expect(session.turnsList[1].folder).toBe('/repo-b');
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return <RightPanel turn={turn} session={session} totalTurns={2} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    expect(Array.from(r.container.querySelectorAll('#d-head span')).some((s) => s.textContent === 'Folder')).toBe(false);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Tools'));
    const cards = Array.from(r.container.querySelectorAll('#d-body .tcard')).map((c) => [
      c.querySelector('.k')!.textContent,
      c.querySelector('.t')!.textContent,
    ]);
    expect(cards).toEqual([
      ['Run', 'cd /repo-b && git log'],
      ['Edit', '/repo-b/a.go'],
    ]);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Events'));
    const lines = Array.from(r.container.querySelectorAll('#d-body td.sm')).map((td) => td.textContent);
    expect(lines).toContain('Bash cd /repo-b && git log');
    expect(lines.some((t) => t?.includes('/repo-b/a.go'))).toBe(true);
    r.unmount();
  });

  it('does not shorten a later turn by the folder guessed from an earlier cd', async () => {
    const src = new ReplayDataSource(
      jsonl([
        ev({ kind: 'turn.started', session: 's1', exchange: 'x1', text: 'work in a' }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x1',
          tool_id: 't1',
          tool_name: 'Bash',
          tool_input: { command: 'cd /repo-a && ls' },
        }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x1',
          tool_id: 't2',
          tool_name: 'Edit',
          tool_input: { file_path: '/repo-a/a.go', old_string: 'a', new_string: 'b' },
        }),
        ev({ kind: 'turn.completed', session: 's1', exchange: 'x1' }),
        ev({ kind: 'turn.started', session: 's1', exchange: 'x2', text: 'work in b' }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x2',
          tool_id: 't3',
          tool_name: 'Bash',
          tool_input: { command: 'cd /repo-b && git log' },
        }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x2',
          tool_id: 't4',
          tool_name: 'Edit',
          tool_input: { file_path: '/repo-b/b.go', old_string: 'a', new_string: 'b' },
        }),
        ev({ kind: 'turn.completed', session: 's1', exchange: 'x2' }),
      ])
    );
    const session = (await openSession(src, 's1'))!;
    expect(session.folder).toBe('/repo-a');
    const turn = session.turnsList[1];
    expect(turn.folder).toBeUndefined();
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return <RightPanel turn={turn} session={session} totalTurns={2} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Tools'));
    const run = Array.from(r.container.querySelectorAll('#d-body .tcard')).find((c) => c.querySelector('.k')!.textContent === 'Run')!;
    expect(run.querySelector('.t')!.textContent).toBe('cd /repo-b && git log');
    const edit = Array.from(r.container.querySelectorAll('#d-body .tcard')).find((c) => c.querySelector('.k')!.textContent === 'Edit')!;
    expect(edit.querySelector('.t')!.textContent).toBe('/repo-b/b.go');
    r.unmount();
  });

  it('does not shorten a turn whose path leaves the guessed folder', async () => {
    const src = new ReplayDataSource(
      jsonl([
        ev({ kind: 'turn.started', session: 's1', exchange: 'x1', text: 'build' }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x1',
          tool_id: 't1',
          tool_name: 'Bash',
          tool_input: { command: 'cd /repo && make' },
        }),
        ev({
          kind: 'tool.requested',
          session: 's1',
          exchange: 'x1',
          tool_id: 't2',
          tool_name: 'Edit',
          tool_input: { file_path: '/repo/../other/a.ts', old_string: 'a', new_string: 'b' },
        }),
      ])
    );
    const session = (await openSession(src, 's1'))!;
    expect(session.folder).toBe('/repo');
    const turn = session.turnsList[0];
    expect(turn.folder).toBeUndefined();
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return <RightPanel turn={turn} session={session} totalTurns={1} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Tools'));
    const run = Array.from(r.container.querySelectorAll('#d-body .tcard')).find((c) => c.querySelector('.k')!.textContent === 'Run')!;
    expect(run.querySelector('.t')!.textContent).toBe('cd /repo && make');
    const edit = Array.from(r.container.querySelectorAll('#d-body .tcard')).find((c) => c.querySelector('.k')!.textContent === 'Edit')!;
    expect(edit.querySelector('.t')!.textContent).toBe('/repo/../other/a.ts');
    r.unmount();
  });

  it('the call panel shows the command, not the cd into the session folder', async () => {
    const session = (await openSession(new ReplayDataSource(rawSessions), 'rec-tools'))!;
    const turn = session.turnsList[0];
    const call = callGroups(turn.detail!).groups[1];
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return (
        <RightPanel
          turn={turn}
          session={session}
          totalTurns={session.turnsList.length}
          level="call"
          callId={call.pair.requested.id}
          selection={sel}
          onSelectEvent={setSel}
        />
      );
    };
    const r = await render(<Harness />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Reply'));
    const bash = Array.from(r.container.querySelectorAll('#d-body td.sm')).find((td) => td.textContent!.includes('go test'))!;
    expect(bash.textContent).toBe('go test -v ./... 2>&1; echo "exit: $?"');
    expect(bash.textContent).not.toContain('cd /private/tmp');
    r.unmount();
  });
});
