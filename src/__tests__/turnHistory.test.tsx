// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { App } from '../App';
import { LiveDataSource } from '../data/LiveDataSource';
import { click, ev, liveReplay, render, until } from './helpers';

it('loading earlier turns keeps the newest turn after a late snapshot read', async () => {
  const live = new LiveDataSource({ baseUrl: 'http://cockpit.test' });
  const turn = (number: number) => ({ id: 'T' + number, session: 'abc', state: 'completed', number, started_seq: number });
  const canceled = { id: 'stopped', session: 'abc', state: 'canceled' };
  const page = (seq: number, turns: unknown[], next_before: number | null) => Response.json({ store: 's', seq, turns, next_before });
  let release!: () => void;
  const paused = new Promise<void>((resolve) => { release = resolve; });
  vi.stubGlobal('fetch', vi.fn()
    // The open-session read must count all pages when a canceled turn has no number.
    .mockResolvedValueOnce(page(200, [turn(3), canceled, turn(2)], 2))
    .mockImplementationOnce(async () => { await paused; return page(201, [turn(1)], null); })
    // The selected conversation reads a newer head while that second page is in flight.
    .mockResolvedValueOnce(page(201, [turn(4), turn(3)], 3))
    .mockResolvedValueOnce(page(201, [canceled, turn(2), turn(1)], null)));

  let finished = 0;
  const { source } = liveReplay([ev({ session: 'abc', kind: 'session.registered' })], {
    getTurns: async (id) => {
      const list = await live.getTurns(id);
      finished++;
      return list;
    },
    getOlderTurns: (id) => live.getOlderTurns(id),
    subscribe: (_onEvent, onSnapshot) => {
      source.getSessions().then((rows) => onSnapshot?.(rows.map((r) => ({ ...r, open: true })), { store: 's', seq: 200 }));
      return () => {};
    },
  });
  const app = await render(<App dataSource={source} />);
  const headings = () => [...app.container.querySelectorAll('#convo .tb-h b')].map((el) => el.textContent);
  try {
    await until(() => headings().includes('Turn 4'), 'the newer conversation');
    release();
    await until(() => finished === 2, 'both turn reads');
    await click(app.container.querySelector('.c-older-load'));
    expect(headings()).toContain('Turn 1');
    expect(headings()).toContain('Turn 4');
  } finally {
    release();
    app.unmount();
    vi.unstubAllGlobals();
  }
});
