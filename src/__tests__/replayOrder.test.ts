import { describe, expect, it } from 'vitest';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { ev, jsonl } from './helpers';

describe('ReplayDataSource session order', () => {
  it('orders by the last activity even within one millisecond', async () => {
    const source = new ReplayDataSource(jsonl([
      ev({ kind: 'turn.started', session: 'a', time: '2026-12-24T10:00:00Z', text: 'First' }),
      ev({ kind: 'turn.started', session: 'b', time: '2026-12-24T10:00:01Z', text: 'Second' }),
      ev({ kind: 'turn.started', session: 'c', time: '2026-12-24T10:00:02Z', text: 'Third' }),
      ev({ kind: 'turn.completed', session: 'c', time: '2026-12-24T10:01:00Z' }),
      ev({ kind: 'turn.completed', session: 'a', time: '2026-12-24T10:01:00.0000001Z' }),
      ev({ kind: 'turn.completed', session: 'b', time: '2026-12-24T10:01:00.000000101Z' }),
    ]));

    expect((await source.getSessions()).map((s) => s.id)).toEqual(['b', 'a', 'c']);
  });

  it('breaks equal activity times by session id, like the live API', async () => {
    const source = new ReplayDataSource(jsonl([
      ev({ kind: 'session.registered', session: 'b', time: '2026-12-24T10:01:00.1Z' }),
      ev({ kind: 'session.registered', session: 'a', time: '2026-12-24T10:01:00.100000000Z' }),
    ]));

    expect((await source.getSessions()).map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('leaves a session with no activity time after the dated sessions', async () => {
    const source = new ReplayDataSource(jsonl([
      ev({ kind: 'session.registered', session: 'missing', time: '' }),
      ev({ kind: 'session.registered', session: 'known', time: '2026-12-24T10:01:00Z' }),
    ]));

    expect((await source.getSessions()).map((s) => s.id)).toEqual(['known', 'missing']);
  });
});
