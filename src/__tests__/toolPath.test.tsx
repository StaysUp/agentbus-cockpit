// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { RightPanel } from '../components/RightPanel';
import { ReplayDataSource } from '../data/ReplayDataSource';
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
  it('an edit that deletes text, with an empty new_string, still reads "(edit)"', () => {
    expect(toolInputSummary({ file_path: '/repo/src/a.ts', old_string: 'x', new_string: '' }, 80)).toBe('/repo/src/a.ts (edit)');
    expect(toolInputSummary({ file_path: `${DIR}/calc.go`, old_string: 'a', new_string: '' }, 80)).toBe(
      '…/63d2ec21-7c6e-4476-86d0-83fe1e490ac8/scratchpad/recordings/work/calc.go (edit)'
    );
  });
  it('a command that is cut keeps its start and ends in "…", within the limit', () => {
    const cmd = `cd ${DIR} && go test ./...`;
    expect(toolInputSummary({ command: cmd }, 80)).toBe(`${cmd.slice(0, 79)}…`);
    expect(toolInputSummary('x'.repeat(81), 80)).toBe(`${'x'.repeat(79)}…`);
    expect(toolInputSummary({ pattern: 'x'.repeat(100) }, 80)).toBe(`{"pattern":"${'x'.repeat(67)}…`);
  });
  it('a command that fits, to the last character, has no "…"', () => {
    expect(toolInputSummary({ command: 'go test ./...' }, 80)).toBe('go test ./...');
    expect(toolInputSummary({ command: 'x'.repeat(80) }, 80)).toBe('x'.repeat(80));
  });
  it('a command stays within a very small limit', () => {
    expect([0, 1, 2].map((max) => toolInputSummary({ command: 'ls -la' }, max))).toEqual(['', '…', 'l…']);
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
  it('a long command and a long output end in "…"; short ones do not', async () => {
    const cmd = `cd ${DIR} && go test ./...`;
    const src = new ReplayDataSource(
      jsonl([
        ev({ kind: 'turn.started', session: 's1', exchange: 'x1', text: 'run the tests' }),
        ev({ kind: 'tool.requested', session: 's1', exchange: 'x1', tool_id: 't1', tool_name: 'Bash', tool_input: { command: cmd } }),
        ev({ kind: 'tool.completed', session: 's1', exchange: 'x1', tool_id: 't1', tool_name: 'Bash', tool_output: 'z'.repeat(81) }),
        ev({ kind: 'tool.requested', session: 's1', exchange: 'x1', tool_id: 't2', tool_name: 'Bash', tool_input: { command: 'ls' } }),
        ev({ kind: 'tool.completed', session: 's1', exchange: 'x1', tool_id: 't2', tool_name: 'Bash', tool_output: 'y'.repeat(80) }),
      ])
    );
    const turn = (await openSession(src, 's1'))!.turnsList[0];
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return <RightPanel turn={turn} totalTurns={1} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent!.startsWith('Events')));
    const cells = Array.from(r.container.querySelectorAll('#d-body td.sm')).map((td) => td.textContent!);
    expect(cells).toContain(`Bash ${cmd.slice(0, 79)}…`);
    expect(cells).toContain(`ok · ${'z'.repeat(79)}…`);
    expect(cells).toContain('Bash ls');
    expect(cells).toContain(`ok · ${'y'.repeat(80)}`);
    r.unmount();
  });
});
