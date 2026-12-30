// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { CallPanel } from '../components/CallPanel';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { callGroups } from '../data/turns';
import { TurnState } from '../data/turnState';
import { CockpitEvent } from '../types';
import { ev, jsonl, openSession, render } from './helpers';

// The empty lines of a model call's Reply tab. "yet" says that more is
// coming, so it shows only while more can come: a reply arrives whole, and
// nothing more comes for a turn that is over.

const asked = [
  ev({ kind: 'turn.started', session: 'c1', exchange: 'x1', text: 'list the files' }),
  ev({ kind: 'model.requested', session: 'c1', exchange: 'x1', model: 'm' }),
];
const replied = (fields: Partial<CockpitEvent>) => [
  ...asked,
  ev({ kind: 'model.responded', session: 'c1', exchange: 'x1', status: 200, ...fields }),
];

// The dim lines of the first call's Reply tab, with its turn in this state.
async function emptyLines(events: CockpitEvent[], state: TurnState): Promise<string[]> {
  const session = (await openSession(new ReplayDataSource(jsonl(events)), 'c1'))!;
  const turn = { ...session.turnsList[0], state };
  const call = callGroups(turn.detail!).groups[0];
  const r = await render(<CallPanel turn={turn} call={call} tab="reply" onTab={() => undefined} />);
  const lines = Array.from(r.container.querySelectorAll('#d-body p.dim')).map((p) => p.textContent!);
  r.unmount();
  return lines;
}

describe('the empty lines of a model call', () => {
  it('say "yet" while the reply is still to come', async () => {
    expect(await emptyLines(asked, 'working')).toEqual(['No reply yet.', 'No tool calls yet.']);
  });

  it.each<TurnState>(['completed', 'failed', 'canceled'])('do not say "yet" when the turn is %s and no reply came', async (state) => {
    expect(await emptyLines(asked, state)).toEqual(['No reply.', 'No tool calls.']);
  });

  it('do not wait for text once the reply is in, and wait for its tool calls while the turn works', async () => {
    expect(await emptyLines(replied({ stop_reason: 'tool_use' }), 'working')).toEqual(['No text.', 'No tool calls yet.']);
  });

  it('do not wait for tool calls after the last answer of a completed turn', async () => {
    expect(await emptyLines(replied({ stop_reason: 'end_turn', text: 'Two files.' }), 'completed')).toEqual(['No tool calls.']);
  });

  it('do not wait for anything after a failed call', async () => {
    expect(await emptyLines(replied({ status: 529, error: 'overloaded' }), 'failed')).toEqual(['No text.', 'No tool calls.']);
  });
});
