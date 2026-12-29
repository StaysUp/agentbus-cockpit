// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { RightPanel, usePanelTabs } from '../components/RightPanel';
import { buildTurns } from '../data/turns';
import { CockpitEvent, Level } from '../types';
import { click, ev, render, Rendered, unmountAll } from './helpers';

afterEach(unmountAll);

type Refused = { path: string; operation?: string; process?: string; unconfirmed?: boolean; expected?: boolean };

// wall.refused as the service of 0.7.7 stores it: path, operation and process
// are always there, and empty when they are not known.
const refusal = (refused: Refused, tool_id?: string): CockpitEvent =>
  ev({
    kind: 'wall.refused',
    turn: 'T1',
    refused: { operation: '', process: '', ...refused },
    text: 'why, in fixed words',
    ...(tool_id ? { tool_id, tool_name: 'Bash' } : {}),
  });

// One turn whose one reply asked for two commands, a and b; both failed.
function turnWith(...refusals: CockpitEvent[]) {
  const at = { turn: 'T1', exchange: 'x1' };
  return buildTurns('s1', [
    ev({ kind: 'turn.started', ...at, text: 'go' }),
    ev({ kind: 'model.requested', ...at, model: 'm1' }),
    ev({ kind: 'model.responded', ...at, status: 200, text: 'on it' }),
    ev({ kind: 'tool.requested', ...at, tool_id: 'a', tool_name: 'Bash', tool_input: { command: 'touch /etc/a' } }),
    ev({ kind: 'tool.requested', ...at, tool_id: 'b', tool_name: 'Bash', tool_input: { command: 'ls' } }),
    ev({ kind: 'tool.completed', ...at, tool_id: 'a', tool_error: true, tool_output: 'Exit code 1\ntouch: Operation not permitted' }),
    ev({ kind: 'tool.completed', ...at, tool_id: 'b', tool_error: false, tool_output: 'x' }),
    ...refusals,
    ev({ kind: 'turn.completed', ...at, outcome: 'finished' }),
  ])[0];
}

async function panel(turn: ReturnType<typeof turnWith>, level: Level = 'turn'): Promise<Rendered> {
  const Host = () => {
    const tabs = usePanelTabs();
    return <RightPanel turn={turn} totalTurns={1} level={level} callId={turn.detail!.modelCalls[0].requested.id} tabs={tabs} />;
  };
  return render(<Host />);
}
const tab = (r: Rendered, name: string) => click([...r.container.querySelectorAll('#d-tabs .tab')].find((t) => t.textContent === name));
const marks = (r: Rendered) => [...r.container.querySelectorAll('.refused')].map((m) => m.textContent);

// The marks on each tool call, a then b, in the Tools tab and in the call view.
async function marksOf(turn: ReturnType<typeof turnWith>): Promise<{ tools: string[][]; call: string[][] }> {
  const read = (r: Rendered, each: string) =>
    [...r.container.querySelectorAll(each)].map((c) => [...c.querySelectorAll('.refused')].map((m) => m.textContent ?? ''));
  const t = await panel(turn);
  await tab(t, 'Tools');
  const c = await panel(turn, 'call');
  await tab(c, 'Reply');
  return { tools: read(t, '.tcard'), call: read(c, '.asked tbody tr') };
}

describe('a tool call refused in the box', () => {
  it('has a refused mark with the path, on the call its tool_id names and no other', async () => {
    const got = await marksOf(turnWith(refusal({ path: '/private/etc/a', operation: 'file-write-create', process: 'touch' }, 'a')));
    expect(got).toEqual({ tools: [['refused · /private/etc/a'], []], call: [['refused · /private/etc/a'], []] });
  });

  it('says possibly refused when only the system\'s words were seen', async () => {
    const got = await marksOf(turnWith(refusal({ path: '', unconfirmed: true }, 'b')));
    expect(got).toEqual({ tools: [[], ['possibly refused']], call: [[], ['possibly refused']] });
  });

  it('shows no blank path when the path is empty', async () => {
    const turn = turnWith(refusal({ path: '' }, 'a'));
    expect(await marksOf(turn)).toEqual({ tools: [['refused'], []], call: [['refused'], []] });
    const r = await panel(turn);
    await tab(r, 'Tools');
    expect(r.container.querySelector('.refused code')).toBeNull();
    expect(r.container.querySelector('.tcard-h')!.getAttribute('aria-label')).toBe('Run touch /etc/a exit 1 refused');
  });

  it('has one mark for several writes: the first path and how many more, and every path once opened', async () => {
    const turn = turnWith(refusal({ path: '/etc/a' }, 'a'), refusal({ path: '/etc/b' }, 'a'), refusal({ path: '/etc/a' }, 'a'), refusal({ path: '/etc/c' }, 'a'));
    const r = await panel(turn);
    await tab(r, 'Tools');
    expect(marks(r)).toEqual(['refused · /etc/a · 2 more']);
    await click(r.container.querySelector('.tcard-h'));
    expect([...r.container.querySelectorAll('.refused code')].map((c) => c.textContent)).toEqual(['/etc/a', '/etc/b', '/etc/c']);
  });

  it('is refused, not possibly, when the wall reported one of its writes', async () => {
    const got = await marksOf(turnWith(refusal({ path: '', unconfirmed: true }, 'a'), refusal({ path: '/etc/a' }, 'a')));
    expect(got.tools).toEqual([['refused · /etc/a'], []]);
  });
});

// Each refusal keeps its one row in the Events tab. These two are marked on
// no call, so that row is the only place they show.
describe('a refusal that marks no call', () => {
  const rows = async (turn: ReturnType<typeof turnWith>) => {
    const r = await panel(turn);
    await tab(r, 'Events');
    return [...r.container.querySelectorAll('.events tr.ev .ty')].filter((k) => k.textContent === 'wall.refused').length;
  };

  it('with no tool_id shows once, in Events, while a named one beside it is marked', async () => {
    const turn = turnWith(refusal({ path: '/etc/z' }), refusal({ path: '/etc/a' }, 'a'));
    expect(await marksOf(turn)).toEqual({ tools: [['refused · /etc/a'], []], call: [['refused · /etc/a'], []] });
    expect(await rows(turnWith(refusal({ path: '/etc/z' })))).toBe(1);
  });

  it('is not taken by a call that has no id either', async () => {
    const at = { turn: 'T1', exchange: 'x1' };
    const turn = buildTurns('s1', [
      ev({ kind: 'turn.started', ...at }),
      ev({ kind: 'model.requested', ...at }),
      ev({ kind: 'model.responded', ...at, status: 200 }),
      ev({ kind: 'tool.requested', ...at, tool_name: 'Bash', tool_input: { command: 'ls' } }),
      refusal({ path: '/etc/z' }),
    ])[0];
    expect(await marksOf(turn)).toEqual({ tools: [[]], call: [[]] });
  });

  it('labelled expected keeps its quiet row, and marks no call beside one that is refused', async () => {
    const quiet = refusal({ path: '/Users/ana/.claude/plugins', expected: true }, 'b');
    const turn = turnWith(quiet, refusal({ path: '/etc/a' }, 'a'));
    expect(await marksOf(turn)).toEqual({ tools: [['refused · /etc/a'], []], call: [['refused · /etc/a'], []] });
    expect(await rows(turnWith(quiet))).toBe(1);
  });
});
