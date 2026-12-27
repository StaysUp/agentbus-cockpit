import { describe, expect, it } from 'vitest';
import jsonlContent from '../../testdata/sessions-v0.jsonl?raw';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { ev, jsonl, openSession } from './helpers';

describe('ReplayDataSource', () => {
  const dataSource = new ReplayDataSource(jsonlContent);

  it('names the agent of every session, with its usage', async () => {
    const sessions = await dataSource.getSessions();
    expect(sessions.map((s) => s.agent)).toEqual(['claude', 'claude']);
    for (const s of sessions) {
      expect(s.usage.input_tokens).toBeGreaterThan(0);
      expect(s.usage.output_tokens).toBeGreaterThan(0);
    }
  });

  it('parses sessions correctly', async () => {
    const sessions = await dataSource.getSessions();
    expect(sessions.length).toBe(2);
    const ids = sessions.map((s) => s.id);
    expect(ids).toContain('rec-tools');
    expect(ids).toContain('rec-chat');

    const recTools = sessions.find((s) => s.id === 'rec-tools');
    expect(recTools?.turns).toBe(2);
    expect(recTools?.title).toContain('Add a Sub function');

    const recChat = sessions.find((s) => s.id === 'rec-chat');
    expect(recChat?.turns).toBe(1);
    expect(recChat?.title).toBe('In two sentences, what is a table test in Go?');
  });

  it.each([undefined, 't1'])('uses the latest rename in sequence order (turn: %s)', async (turn) => {
    const source = new ReplayDataSource(jsonl([
      ev({ kind: 'turn.started', seq: 1, turn, text: 'Original prompt' }),
      ev({ kind: 'turn.completed', seq: 2, turn }),
      ev({ kind: 'session.renamed', seq: 4, turn, title: '  Latest title  ' }),
      ev({ kind: 'session.renamed', seq: 3, title: 'Earlier title' }),
    ]));

    const [session] = await source.getSessions();
    expect.soft(session.title).toBe('Latest title');
    expect(session.turns).toBe(1);
    const { turns } = await source.getTurns(session.id);
    expect(turns).toMatchObject([{ prompt: 'Original prompt', state: 'completed' }]);
  });

  it.each([undefined, 't1'])('replays an archive without adding a turn (turn: %s)', async (turn) => {
    const source = new ReplayDataSource(jsonl([
      ev({ kind: 'turn.started', seq: 1, turn, text: 'Original prompt' }),
      ev({ kind: 'turn.completed', seq: 2, turn }),
      ev({ kind: 'session.archived', seq: 3, archived: true }),
    ]));

    const [session] = await source.getSessions();
    expect(session).toMatchObject({ archived: true, turns: 1 });
    const { turns } = await source.getTurns(session.id);
    expect(turns).toMatchObject([{ prompt: 'Original prompt', state: 'completed' }]);
  });

  it.each([undefined, null, false])('uses the latest archive event in sequence order (archived: %s)', async (archived) => {
    const source = new ReplayDataSource(jsonl([
      ev({ kind: 'turn.started', seq: 1, turn: 't1', text: 'Original prompt' }),
      ev({ kind: 'turn.completed', seq: 2, turn: 't1' }),
      ev({ kind: 'session.archived', seq: 4, archived }),
      ev({ kind: 'session.archived', seq: 3, archived: true }),
    ]));

    const [session] = await source.getSessions();
    expect(session.archived).toBeUndefined();
  });

  it('uses the created title until the session is renamed', async () => {
    const events = [
      ev({ kind: 'session.created', title: 'Created title' }),
      ev({ kind: 'turn.started', text: 'Original prompt' }),
      ev({ kind: 'turn.completed' }),
    ];
    const [created] = await new ReplayDataSource(jsonl(events)).getSessions();
    expect(created).toMatchObject({ title: 'Created title', turns: 1 });

    const rename = ev({ kind: 'session.renamed', title: 'Renamed title' });
    const [renamed] = await new ReplayDataSource(jsonl([...events, rename])).getSessions();
    expect(renamed).toMatchObject({ title: 'Renamed title', turns: 1 });
  });

  it.each([undefined, 'Earlier title'])('skips empty renames (earlier title: %s)', async (title) => {
    const source = new ReplayDataSource(jsonl([
      ev({ kind: 'turn.started', text: 'Original prompt' }),
      ev({ kind: 'turn.completed' }),
      ev({ kind: 'session.renamed', title }),
      ev({ kind: 'session.renamed', title: '  ' }),
      ev({ kind: 'session.renamed' }),
    ]));
    const [session] = await source.getSessions();
    expect(session).toMatchObject({ title: title || 'Original prompt', turns: 1 });
  });

  it('extracts session details and turns inline', async () => {
    const detail = await openSession(dataSource, 'rec-tools');
    expect(detail).not.toBeNull();
    expect(detail?.turnsList.length).toBe(2);

    const turn1 = detail!.turnsList[0];
    expect(turn1.turnNumber).toBe(1);
    expect(turn1.prompt).toContain('Add a Sub function');
    expect(turn1.detail!.rawPrompt).toContain('<system-reminder>');
    expect(turn1.outcome).toBe('finished');
    expect(turn1.detail!.modelCalls.length).toBe(3);
    expect(turn1.detail!.toolCalls.length).toBe(4); // Bash, Edit, Write, Bash

    // Verify tool calls have inputs and outputs
    const firstTool = turn1.detail!.toolCalls[0];
    expect(firstTool.requested.tool_name).toBe('Bash');
    expect(firstTool.completed?.tool_output).toBeDefined();

    // Verify turn 2
    const turn2 = detail!.turnsList[1];
    expect(turn2.turnNumber).toBe(2);
    expect(turn2.prompt).toContain('Now add a Mul function');
    expect(turn2.detail!.modelCalls.length).toBe(2);
    expect(turn2.detail!.toolCalls.length).toBe(3); // Edit, Edit, Bash
    expect(turn2.detail!.agentResponse).toContain('Mul');
  });

  it('handles chat-only session', async () => {
    const detail = await openSession(dataSource, 'rec-chat');
    expect(detail).not.toBeNull();
    expect(detail?.turnsList.length).toBe(1);

    const turn = detail!.turnsList[0];
    expect(turn.prompt).toBe('In two sentences, what is a table test in Go?');
    expect(turn.detail!.modelCalls.length).toBe(1);
    expect(turn.detail!.toolCalls.length).toBe(0);
    expect(turn.detail!.agentResponse).toContain('A table test in Go');
  });
});
