// @vitest-environment jsdom
// A turn can answer more than once: Claude Code resumes after its own
// background command ends, so one turn has several turn.completed. The turn
// shows every answer in order, not only the last.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { RightPanel } from '../components/RightPanel';
import { buildTurns, createEmptyUsage, summarizeSession, turnDetail } from '../data/turns';
import { CockpitEvent, SessionDetail } from '../types';
import { click, render, unmountAll } from './helpers';

afterEach(() => unmountAll());

let seq = 0;
const ev = (kind: string, time: string, f: Partial<CockpitEvent> = {}): CockpitEvent =>
  ({ id: `e${++seq}`, seq, kind, time, session: 's', turn: 'T1', ...f }) as CockpitEvent;

// One turn: a first answer (a table for the person), a background command
// ends, the agent resumes and answers again.
const events = (): CockpitEvent[] => [
  ev('turn.started', '2026-11-26T14:50:00Z', { text: 'pick one', agent: 'claude' }),
  ev('model.requested', '2026-11-26T14:56:40Z', { exchange: 'x1' }),
  ev('model.responded', '2026-11-26T14:56:48Z', { exchange: 'x1', text: '| a | b |\n|---|---|\n| 1 | 2 |' }),
  ev('turn.completed', '2026-11-26T14:56:49Z', { exchange: 'x1' }),
  ev('model.requested', '2026-11-26T15:00:50Z', { exchange: 'x2' }),
  ev('model.responded', '2026-11-26T15:00:55Z', { exchange: 'x2', text: 'The build finished.' }),
  ev('turn.completed', '2026-11-26T15:00:56Z', { exchange: 'x2' }),
];

describe('a turn that answered twice', () => {
  it('keeps both answers, in order, each with its time', () => {
    expect(turnDetail(events()).answers).toEqual([
      { text: '| a | b |\n|---|---|\n| 1 | 2 |', time: '2026-11-26T14:56:49Z' },
      { text: 'The build finished.', time: '2026-11-26T15:00:56Z' },
    ]);
  });

  it('a turn that answered once has one answer', () => {
    expect(turnDetail(events().slice(0, 4)).answers).toHaveLength(1);
  });

  it('a file link in every answer reports the click for its turn, in the chat and the Result tab', async () => {
    const seen = events().map((e) =>
      e.kind === 'model.responded' ? { ...e, text: `See [file](/w/${e.exchange}.ts:4)` } : e
    );
    const turnsList = buildTurns('s', seen);
    const session = { ...summarizeSession('s', seen, turnsList), turnsList };
    const got: string[] = [];
    const onOpenFile = (turn: { id: string }, _base: unknown, file: { full: string }) => {
      got.push(`${turn.id} ${file.full}`);
    };
    const want = [`${turnsList[0].id} /w/x1.ts:4`, `${turnsList[0].id} /w/x2.ts:4`];
    for (const screen of [
      <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} onOpenFile={onOpenFile} />,
      <RightPanel turn={turnsList[0]} totalTurns={1} selection={null} onSelectEvent={() => {}} onOpenFile={onOpenFile} />,
    ]) {
      got.length = 0;
      const r = await render(screen);
      for (const link of r.container.querySelectorAll('.md-file')) await click(link);
      expect(got).toEqual(want);
      r.unmount();
    }
  });

  it('keeps the first answer above the next live call, then shows both answers once', async () => {
    const run = [
      ev('run.started', '2026-11-26T14:49:59Z'),
      ...events(),
      ev('run.ended', '2026-11-26T15:00:57Z', { exit_code: 0 }),
    ];
    function conversation(seen: CockpitEvent[], fetchedReply?: string) {
      const turnsList = buildTurns('s', seen);
      if (fetchedReply !== undefined) {
        turnsList[0] = { ...turnsList[0], reply: fetchedReply, answers: [{ text: fetchedReply, time: run[4].time }] };
      }
      const session = { ...summarizeSession('s', seen, turnsList), turnsList };
      return (
        <ConvoColumn
          session={session}
          selectedTurn={null}
          onSelectTurn={() => {}}
          onStop={async () => {}}
          live={{ turn: 'T1', events: seen }}
        />
      );
    }
    const r = await render(conversation(run.slice(0, 6)));
    const entries = [...r.container.querySelectorAll('.tb .m-agent, .tb .m-live')];
    expect(entries).toHaveLength(2);
    expect(entries[0].querySelector('table')).not.toBeNull();
    expect(entries[1].textContent).toContain('waiting on the model · call 2');
    expect(r.container.querySelectorAll('.wait-stop')).toHaveLength(1);
    expect(entries[1].querySelector('.wait-stop')).not.toBeNull();

    // Events can get ahead of the single-turn API. Its first reply still
    // appears once while the read of the second reply is in flight.
    await act(async () => r.root.render(conversation(run.slice(0, 7), run[3].text as string)));
    expect(r.container.querySelectorAll('.tb .m-agent')).toHaveLength(1);
    expect(r.container.querySelector('.tb .m-agent table')).not.toBeNull();
    expect(r.container.querySelectorAll('.tb-foot .wait-stop')).toHaveLength(1);

    // The second reply arrives just before its turn.completed. Both answers
    // stay visible then and when the run ends.
    for (const seen of [run.slice(0, 7), run]) {
      await act(async () => r.root.render(conversation(seen)));
      const answers = [...r.container.querySelectorAll('.tb .m-agent')];
      expect(answers).toHaveLength(2);
      expect(answers[0].querySelector('table')).not.toBeNull();
      expect(answers[1].textContent).toBe('The build finished.');
      expect(r.container.querySelector('.tb .m-live')).toBeNull();
    }
    expect(r.container.querySelector('.wait-stop')).toBeNull();
  });

  it('shows the first answer above the last in the conversation', async () => {
    const evs = events();
    const [t] = buildTurns('s', evs);
    const detail = turnDetail(evs);
    const s = { id: 's', title: 's', agent: 'claude', turns: 1, turnsList: [{ ...t, detail }], usage: createEmptyUsage() } as unknown as SessionDetail;
    const r = await render(<ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} />);
    const replies = [...r.container.querySelectorAll('.tb .m-agent')];
    expect(replies).toHaveLength(2);
    expect(replies[0].querySelector('table')).not.toBeNull();
    expect(replies[1].textContent).toContain('The build finished.');
    expect(r.container.querySelector('.m-agent.earlier + .tb-foot time')?.getAttribute('datetime')).toBe('2026-11-26T14:56:49Z');
  });
});
