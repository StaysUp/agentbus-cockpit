// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import { LiveDataSource } from '../data/LiveDataSource';
import { turnDetail } from '../data/turns';
import { flush, render, unmountAll } from './helpers';
import type { DataSource } from '../types';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const row = (id: string) => ({ id, title: id, agent: 'claude', client: '', started: '2026-11-18T00:00:00Z', last: '2026-11-18T00:01:00Z', open: false, turns: 1, usage: null });

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

// P1 #1: sessions after the first API page reach the sidebar.
it('retains sessions beyond the first API page', async () => {
  const fetcher = vi.fn(async (input: string) => {
    const u = new URL(input);
    return u.searchParams.has('before')
      ? json({ store: 's', seq: 100, sessions: [row('older')], next_before: null })
      : json({ store: 's', seq: 100, sessions: [row('newer')], next_before: 7 });
  });
  vi.stubGlobal('fetch', fetcher);
  const list = await new LiveDataSource({ baseUrl: 'http://service.test' }).getSessions();
  expect(list.map((s) => s.id)).toEqual(['newer', 'older']);
});

// P1 #2: a turn's whole reply stays visible when its events carry no reply text.
it('keeps a full turn reply visible when its events carry no reply text', async () => {
  const events = [
    { id: 'e1', seq: 1, time: '2026-11-18T00:00:00Z', session: 's1', turn: 'T1', kind: 'turn.started', exchange: 'x1', text: '' },
    { id: 'e2', seq: 2, time: '2026-11-18T00:00:01Z', session: 's1', turn: 'T1', kind: 'model.requested', exchange: 'x1' },
    { id: 'e3', seq: 3, time: '2026-11-18T00:00:02Z', session: 's1', turn: 'T1', kind: 'model.responded', exchange: 'x1', status: 200 },
    { id: 'e4', seq: 4, time: '2026-11-18T00:00:03Z', session: 's1', turn: 'T1', kind: 'turn.completed' },
  ];
  const source: DataSource = {
    getSessions: async () => [row('s1')],
    getTurns: async () => ({ turns: [{ id: 'T1', sessionId: 's1', turnNumber: 1, startedAt: events[0].time, prompt: '', state: 'completed', usage: null, costUsd: null, costComplete: true }] }),
    getTurn: async () => turnDetail(events),
    getTurnText: async () => ({ prompt: 'The whole prompt', reply: 'The whole reply from the single turn' }),
  } as unknown as DataSource;
  const r = await render(<App dataSource={source} />);
  await flush();
  await flush();
  expect(r.container.querySelector('#convo')?.textContent).toContain('The whole reply from the single turn');
  r.unmount();
});
