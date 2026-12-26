// The cockpit's one reader of a notice, on the texts of the service's own test
// (notice/notice_test.go), so both read a text alike.
import { describe, expect, it } from 'vitest';
import { AGENTBUS, KINDS, Notice, noticeAgent, noticeOf, noticeTitle, promptLabel, readMessage, readNotice } from '../data/notice';

const write = (n: Notice) => `[AgentBus notice: ${n.kind}, from ${n.from}]\n\n${n.body}`;
const OLD = '[AgentBus] This message is from AgentBus, not from the person: ';

describe('readNotice', () => {
  it('reads every kind back as it was written, from AgentBus and from an agent', () => {
    for (const kind of KINDS)
      for (const from of [AGENTBUS, 'agent Reviewer', 'agent a, from b] c'])
        for (const body of ['one line', 'first\n\nsecond\n', '[AgentBus notice: result, from AgentBus]\n\ninner', '']) {
          expect(readNotice(write({ from, kind, body }))).toEqual({ from, kind, body });
        }
  });

  it.each([
    '', 'hello', '[AgentBus notice: ', '[AgentBus notice: result, from AgentBus]', '[AgentBus notice: praise, from AgentBus]\n\nx',
    '[AgentBus notice: result, from the person]\n\nx', '[AgentBus notice: result]\n\nx', '[AgentBus notice: note, from AgentBus\n\nx]',
    ' [AgentBus notice: note, from AgentBus]\n\nx', '[AgentBus notice: note, from AgentBus]\nmore]\n\nx', '[AgentBus] hello',
    '[AgentBus notice: note, from agent ]\n\nx', '[AgentBus notice: note, from agent   ]\n\nx', '[AgentBus] A notebook is on the desk',
    // A name with a space Go takes and JavaScript does not is not as written.
    '[AgentBus notice: note, from agent a\u0085b]\n\nx', '[AgentBus notice: note, from agent a  b]\n\nx',
  ])('takes no other text for one: %j', (text) => {
    expect(readNotice(text)).toBeNull();
  });

  it.each([
    ['[AgentBus] A note from AgentBus, not from the person: your folder changed', 'note', 'your folder changed'],
    ['[AgentBus] A note worded by another build', 'note', 'worded by another build'],
    [`${OLD}the turn you asked for has ended, and this is its result.\n\nAgent: x`, 'result', 'the turn you asked for has ended, and this is its result.\n\nAgent: x'],
    [`${OLD}the command you asked AgentBus to run has ended, and this is its result.\n\nCommand: x`, 'command result', 'the command you asked AgentBus to run has ended, and this is its result.\n\nCommand: x'],
    [`${OLD}your last turn stopped because`, 'retry', 'your last turn stopped because'],
  ])('reads the openings of before 0.7.5: %j', (text, kind, body) => {
    expect(readNotice(text)).toEqual({ from: AGENTBUS, kind, body });
  });
});

describe('readMessage', () => {
  const said = 'first\n\nsecond, sent to this session while you work';
  const now = (from: string, by: string) =>
    write({ from, kind: 'note', body: `A message from ${by}, sent to this session while you work (message m_0000000000000004). It is the session's next message: it will not be sent again. You decide whether to act on it now or after the work in hand.\n\n${said}` });
  const old = (who: string) => `[AgentBus] A note with a message ${who}, sent to this session while you work (message m_0000000000000004). It is the session's next message.\n\n${said}`;

  it.each([
    [now(AGENTBUS, 'the person'), AGENTBUS, 'the person'],
    [now('agent a_c', 'agent a_c (session s, turn t)'), 'agent a_c', 'agent a_c (session s, turn t)'],
    [old('from the person'), AGENTBUS, 'the person'],
    [old('from agent a_c, not from the person (session s, turn t)'), 'agent a_c', 'agent a_c (session s, turn t)'],
    [old('from AgentBus, not from the person'), AGENTBUS, 'AgentBus'],
    [old('from another agent, not from the person'), AGENTBUS, 'another agent'],
  ])('reads who sent it and what it says: %#', (text, from, by) => {
    const n = readNotice(text)!;
    expect([n.kind, n.from]).toEqual(['note', from]);
    expect(readMessage(n)).toEqual({ by, text: said });
  });

  it.each([
    write({ from: AGENTBUS, kind: 'note', body: 'your folder changed' }),
    write({ from: AGENTBUS, kind: 'context', body: 'A message from x, sent to this session while you work (message m).\n\ny' }),
    write({ from: AGENTBUS, kind: 'note', body: 'A message from x\n\n, sent to this session while you work' }),
    write({ from: AGENTBUS, kind: 'note', body: 'A message from x, sent to this session while you work (message m). It is' }),
    '[AgentBus] A note',
    '[AgentBus] A note with a message from the person',
  ])('finds none in any other notice: %#', (text) => {
    expect(readMessage(readNotice(text)!)).toBeNull();
  });
});

describe('a turn that AgentBus started', () => {
  const text = write({ from: 'agent Reviewer', kind: 'result', body: 'Agent: Reviewer (id a_1)' });

  it('is known by the record, never by its text alone', () => {
    expect(noticeOf({ prompt: text, origin: { kind: 'result' } })?.kind).toBe('result');
    expect(noticeOf({ prompt: write({ from: AGENTBUS, kind: 'retry', body: 'Your last turn' }), retry: true })?.kind).toBe('retry');
    expect(noticeOf({ prompt: text })).toBeNull();
    expect(noticeOf({ prompt: text, origin: { kind: 'asked' } })).toBeNull();
    expect(promptLabel({ prompt: text })).toBe(text);
    expect(promptLabel({ prompt: text, origin: { kind: 'result' } })).toBe('Result from Reviewer');
  });

  it('names the agent, in an old result by its "Agent:" line', () => {
    const agent = (line: string) => noticeAgent(readNotice(`${OLD}the turn you asked for has ended.\n\n${line}\nTurn: t_1, completed`)!);
    expect(agent('Agent: Reviewer (id a_1, model gpt)')).toBe('Reviewer');
    expect(agent('Agent: Ann (the second)')).toBe('Ann (the second)');
    expect(noticeTitle(readNotice(`${OLD}the command x`)!)).toBe('Command result');
  });
});
