// @vitest-environment jsdom
// A side call (`side` on its events) is a model call beside the agent's own
// line, such as Claude Code's check of a command. Its reply is never the
// turn's reply and never ends the turn.
import { afterEach, describe, expect, it } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { liveStatus } from '../data/liveStatus';
import { buildTurns, summarizeSession, turnDetail } from '../data/turns';
import { CockpitEvent } from '../types';
import { render, unmountAll } from './helpers';

afterEach(() => unmountAll());

const START = Date.UTC(2026, 11, 15, 15, 0, 0);
const ev = (kind: string, sec: number, f: Partial<CockpitEvent> = {}): CockpitEvent =>
  ({ id: `${kind}-${f.exchange ?? ''}-${sec}`, kind, time: new Date(START + sec * 1000).toISOString(), session: 's', turn: 'T1', ...f }) as CockpitEvent;
const at = (events: CockpitEvent[], sec: number) => liveStatus(events, START + sec * 1000);

const started = [
  ev('run.started', 0, { agent: 'claude' }),
  ev('turn.started', 0, { agent: 'claude', folder: '/w', text: 'run the tests' }),
];
const asksForBash = [
  ev('model.requested', 1, { exchange: 'own1', model: 'claude-opus-5-6' }),
  ev('model.responded', 3, { exchange: 'own1', status: 200 }),
  ev('tool.requested', 3, { exchange: 'own1', tool_id: 'b', tool_name: 'Bash', tool_input: { command: 'npm test' } }),
];
const check = (sec: number) => [
  ev('model.requested', sec, { exchange: `side${sec}`, side: true, model: 'claude-sonnet-5' }),
  ev('model.responded', sec + 1, { exchange: `side${sec}`, side: true, status: 200, text: '<severity>5</severity>' }),
];
const answers = [
  ev('tool.completed', 60, { tool_id: 'b', tool_error: false }),
  ev('model.requested', 60, { exchange: 'own2', model: 'claude-opus-5-6' }),
  ev('model.responded', 64, { exchange: 'own2', status: 200, text: 'All tests pass.' }),
  ev('turn.completed', 64, { exchange: 'own2' }),
];

describe('a side call in a running turn', () => {
  it('leaves the line on the command that still runs', () => {
    const status = at([...started, ...asksForBash, ...check(4)], 45);
    expect(status.state).toBe('tools');
    expect(status.line).toBe('running npm test · 42s');
  });

  it('before the first call of the agent, does not read as the turn finishing', () => {
    expect(at([...started, ...check(1)], 5).state).toBe('agent');
  });

  it('after the last answer, leaves the turn finishing since that answer', () => {
    const events = [...started, ...asksForBash, ...answers, ...check(66)];
    expect(at(events.slice(0, -1), 70).line).toBe('waiting for Claude Code to exit · 6s');
    expect(at(events, 70).line).toBe('waiting for Claude Code to exit · 6s');
  });
});

describe('a side call after the last answer', () => {
  const events = [...started, ...asksForBash, ...answers, ...check(66), ev('run.ended', 68, { exit_code: 0 })];

  it("leaves the turn's reply the agent's, and still counts as a call", () => {
    const detail = turnDetail(events);
    expect(detail.agentResponse).toBe('All tests pass.');
    expect(detail.answers?.map((a) => a.text)).toEqual(['All tests pass.']);
    expect(detail.modelCalls).toHaveLength(3);
  });

  it('is not the answer of a completion whose own reply has no text', () => {
    const [done, asked, replied, completed] = answers;
    const silent = [done, asked, ...check(61), { ...replied, text: undefined }, completed];
    expect(turnDetail([...started, ...asksForBash, ...silent]).answers).toEqual([]);
  });

  it("shows the agent's model and reply in the conversation", async () => {
    const turnsList = buildTurns('s', events);
    expect(turnsList[0].model).toBe('claude-opus-5-6');
    const session = { ...summarizeSession('s', events, turnsList), turnsList };
    const r = await render(<ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} />);
    expect(r.container.querySelector('.tb-model')?.textContent).toBe('claude-opus-5-6');
    expect(r.container.querySelector('.tb-calls')?.textContent).toBe('3 model calls');
    expect([...r.container.querySelectorAll('.tb .m-agent')].map((x) => x.textContent)).toEqual(['All tests pass.']);
  });
});
