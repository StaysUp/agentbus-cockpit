// @vitest-environment jsdom
// What AgentBus adds to a turn, shown by kind, from the texts of 0.7.5 and
// from those before it.
import { describe, expect, it } from 'vitest';
import { ConvoColumn, QueuedRow } from '../components/ConvoColumn';
import { SessionPanel } from '../components/SessionPanel';
import { createEmptyUsage, turnDetail } from '../data/turns';
import { SavedAgent, SessionDetail, Turn } from '../types';
import { ev, render } from './helpers';

const AGENTS: SavedAgent[] = [{ id: 'a_rev', name: 'Reviewer', harness: 'codex', access: 'subscription' }];
const OLD = '[AgentBus] This message is from AgentBus, not from the person: ';
const turn = (fields: Partial<Turn>): Turn =>
  ({ id: 'T1', turnNumber: 1, sessionId: 's', startedAt: '2026-12-08T10:00:00Z', prompt: 'go', state: 'completed', agent: 'claude', usage: createEmptyUsage(), ...fields }) as Turn;
const session = (turns: Turn[]) => ({ id: 's', title: 's', agent: 'claude', turns: turns.length, turnsList: turns, usage: createEmptyUsage() }) as unknown as SessionDetail;

async function show(t: Partial<Turn>, queued?: QueuedRow[]) {
  const r = await render(<ConvoColumn session={session([turn(t)])} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} queuedTurns={queued} />);
  return r.container;
}
const said = (c: Element) => [c.querySelector('.m-origin')?.textContent, c.querySelector('.bubble')?.textContent];

const RESULT = 'Agent: Gone (id a_gone)\nTurn: t_c, completed\n\nIts final reply:\n\n```\nAll good.\n```';
const COMMAND = 'Command: npm test\nState: completed\nExit code: 0\n';
const RETRY = "our last turn stopped because the model's vendor could not be reached.";

describe('a turn AgentBus started', () => {
  it.each([
    ['now', `[AgentBus notice: result, from agent Gone]\n\n${RESULT}`],
    ['before 0.7.5', `${OLD}the turn you asked for has ended, and this is its result.\n\n${RESULT}`],
  ])('a result is a reply card with the agent’s name, though the agent is removed (%s)', async (_, prompt) => {
    const c = await show({ prompt, origin: { kind: 'result', session: 'c', agent: 'a_gone', replyTo: 'm_1' } });
    expect(c.querySelector('.reply-card .reply-h b')!.textContent).toBe('Gone');
    expect(c.querySelector('.reply-card .reply-body')!.textContent).toBe('All good.');
    expect(c.textContent).not.toContain('[AgentBus');
  });

  it.each([
    ['now', '[AgentBus notice: command result, from AgentBus]\n\n', COMMAND],
    ['before 0.7.5', OLD, `the command you asked AgentBus to run has ended.\n\n${COMMAND}`],
  ])('a command’s result says so (%s)', async (_, open, body) => {
    const c = await show({ prompt: open + body, origin: { kind: 'result', session: 'c', agent: 'shell' } });
    expect(said(c)).toEqual(['Command result, sent by AgentBus', body]);
    expect(c.querySelector('.bubble.delivered')).not.toBeNull();
  });

  it.each([
    ['now', '[AgentBus notice: retry, from AgentBus]\n\n', `Y${RETRY}`],
    ['before 0.7.5', OLD, `y${RETRY}`],
  ])('a retry says so, and is not the person’s (%s)', async (_, open, body) => {
    const c = await show({ prompt: open + body, retry: true });
    expect(said(c)).toEqual(['Retry, sent by AgentBus', body]);
    expect(c.querySelector('.m-user.from-agent')).not.toBeNull();
  });

  it('a person’s message that looks like a notice stays the person’s', async () => {
    const prompt = '[AgentBus notice: result, from agent Gone]\n\nhello';
    const c = await show({ prompt });
    expect(said(c)).toEqual([undefined, prompt]);
    expect(c.querySelector('.from-agent, .delivered, .reply-card')).toBeNull();
  });

  it('waits in the queue by its kind, and its turn’s line names it', async () => {
    const prompt = `[AgentBus notice: result, from agent Gone]\n\n${RESULT}`;
    const c = await show({}, [
      { id: 'q1', prompt, byOthers: true, byAgentBus: true },
      { id: 'q2', prompt, byOthers: true },
    ]);
    const rows = [...c.querySelectorAll('.tb.pending')];
    expect(said(rows[0])).toEqual(['Result from Gone, sent by AgentBus', RESULT]);
    expect(said(rows[1])).toEqual([undefined, prompt]);
    const p = await render(<SessionPanel session={session([turn({ prompt, origin: { kind: 'result' } })])} agentName="x" onSelectTurn={() => {}} />);
    expect(p.container.querySelector('.turns td:nth-child(2)')!.textContent).toBe('Result from Gone');
  });
});

describe('what a turn was given while it worked', () => {
  const given = async (added: Record<string, unknown>[]) => {
    const events = [ev({ session: 's', kind: 'turn.started', turn: 'T1', text: 'go', agent: 'claude' }), ev({ session: 's', kind: 'context.added', turn: 'T1', added: added.map((a) => ({ kind: 'note', bytes: 1, ...a })) } as never)];
    return [...(await show({ detail: turnDetail(events) })).querySelectorAll('.m-steer')];
  };
  const message = (from: string, by: string, text: string) => `[AgentBus notice: note, from ${from}]\n\nA message from ${by}, sent to this session while you work (message m_1). It is next.\n\n${text}`;
  const old = (by: string, text: string) => `[AgentBus] A note with a message from ${by}, sent to this session while you work (message m_1). It is next.\n\n${text}`;

  it.each([message('AgentBus', 'the person', 'use main'), old('the person', 'use main')])('a person’s message shows as what they said: %#', async (text) => {
    const [n] = await given([{ text, message: 'm_1', from: { kind: 'person' } }]);
    expect(said(n)).toEqual(['Steer from you · message m_1', 'use main']);
    expect(n.querySelector('.from-agent')).toBeNull();
  });

  it.each([message('agent a_rev', 'agent a_rev (session x, turn y)', 'look'), old('agent a_rev, not from the person (session x, turn y)', 'look')])('an agent’s message names the agent: %#', async (text) => {
    const [n] = await given([{ text, message: 'm_1', from: { kind: 'agent', agent: 'a_rev' } }]);
    expect(said(n)).toEqual(['Steer from Reviewer · message m_1', 'look']);
    expect(n.querySelector('.from-agent')).not.toBeNull();
  });

  it.each(['[AgentBus notice: note, from AgentBus]\n\nyour folder changed', '[AgentBus] A note from AgentBus, not from the person: your folder changed'])('a note of AgentBus’s own: %#', async (text) => {
    const [n] = await given([{ text }]);
    expect(said(n)).toEqual(['Note, sent by AgentBus', 'your folder changed']);
  });

  it('a result AgentBus gave it is a reply card; the same text from a person is their words', async () => {
    const inner = `[AgentBus notice: result, from agent Gone]\n\n${RESULT}`;
    const [a, p] = await given([
      { text: message('AgentBus', 'AgentBus', inner), message: 'm_1', from: { kind: 'agentbus' } },
      { text: message('AgentBus', 'the person', inner), message: 'm_2', from: { kind: 'person' } },
    ]);
    expect(a.querySelector('.reply-card .t')!.textContent).toBe('from Gone');
    expect(p.querySelector('.reply-card')).toBeNull();
    expect(p.querySelector('.bubble')!.textContent).toBe(inner);
  });

  it('a message that only looks like a notice keeps every word', async () => {
    const texts = ['context', 'note'].map((k) => `[AgentBus notice: ${k}, from AgentBus]\n\nhello`);
    const shown = await given(texts.map((text, i) => ({ text, message: `m_${i}`, from: { kind: 'person' } })));
    expect(shown.map((n) => n.querySelector('.bubble')!.textContent)).toEqual(texts);
  });

  it('a piece of its context is not in the conversation', async () => {
    expect(await given([{ text: '[AgentBus notice: context, from AgentBus]\n\nAnother agent asked for this work.' }])).toEqual([]);
  });
});
