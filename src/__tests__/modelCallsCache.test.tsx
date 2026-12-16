// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { RightPanel } from '../components/RightPanel';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { click, ev, jsonl, openSession, render, useSelection } from './helpers';

// The first call of a Claude Code turn writes the prompt to the cache; the
// calls after it read it back. testdata/sessions-v0.jsonl has the same shape:
// its first call wrote 20125 tokens and read none.
describe('the Model calls tab', () => {
  it('shows what each call read from the cache and what it wrote to it', async () => {
    const src = new ReplayDataSource(
      jsonl([
        ev({ kind: 'turn.started', session: 's1', exchange: 'x1', text: 'add Sub' }),
        ev({ kind: 'model.requested', session: 's1', exchange: 'x1', model: 'm' }),
        ev({ kind: 'model.responded', session: 's1', exchange: 'x1', status: 200, stop_reason: 'tool_use',
          usage: { input_tokens: 2, output_tokens: 216, cache_read_tokens: 0, cache_write_tokens: 20125 } }),
        ev({ kind: 'model.requested', session: 's1', exchange: 'x2', model: 'm' }),
        ev({ kind: 'model.responded', session: 's1', exchange: 'x2', status: 200, stop_reason: 'end_turn',
          usage: { input_tokens: 2, output_tokens: 1095, cache_read_tokens: 20125, cache_write_tokens: 1300 } }),
      ])
    );
    const turn = (await openSession(src, 's1'))!.turnsList[0];
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return <RightPanel turn={turn} totalTurns={1} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent!.startsWith('Model calls')));
    const head = Array.from(r.container.querySelectorAll('#d-body thead th')).map((th) => th.textContent);
    const cell = (row: number, name: string) =>
      r.container.querySelectorAll('#d-body tr.ev')[row].querySelectorAll('td')[head.indexOf(name)]?.textContent;
    expect(cell(0, 'Cache read')).toBe('0');
    expect(cell(0, 'Cache write')).toBe('20125');
    expect(cell(1, 'Cache read')).toBe('20125');
    expect(cell(1, 'Cache write')).toBe('1300');
    // The rows add up to the turn's tokens in the head: 42865, 42.9k.
    const cols = ['In', 'Cache read', 'Cache write', 'Out'];
    expect([0, 1].reduce((n, row) => cols.reduce((m, name) => m + Number(cell(row, name)), n), 0)).toBe(42865);
    expect(r.container.querySelector('#d-head')!.textContent).toContain('42.9k');
    // An open call's detail spans the whole row.
    await click(r.container.querySelectorAll('#d-body tr.ev')[0]);
    const open = Array.from(r.container.querySelectorAll('#d-body tr.ev-open td')) as HTMLTableCellElement[];
    expect(open.reduce((n, td) => n + td.colSpan, 0)).toBe(head.length);
    // The two cache headers may take two lines on a narrow screen
    // (narrow.css, checked in narrowCss.test.ts): less width on a phone.
    const wrap = Array.from(r.container.querySelectorAll('#d-body thead th.wrap')).map((th) => th.textContent);
    expect(wrap).toEqual(['Cache read', 'Cache write']);
    r.unmount();
  });
});
