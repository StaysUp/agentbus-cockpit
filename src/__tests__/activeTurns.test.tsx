// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { TurnsClient } from '../data/jobs';
import { POLL_MS, type QueueView, useQueue } from '../data/useJobs';
import { MachinesView, render, unmountAll } from './helpers';

afterEach(() => {
  unmountAll();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([199, 200, 201])('keeps one working turn behind %i newer completed turns until it ends', async (newer) => {
  vi.useFakeTimers();
  const at = (seq: number) => new Date(Date.UTC(2026, 10, 5, 9, 0, seq)).toISOString();
  const base = { agent: 'codex', folder: '/w' };
  const waiting = { ...base, id: 'queued', session: 'pending', state: 'submitted', asked: at(1) };
  const old = { ...base, id: 'old', session: 'long', state: 'working', started_seq: 2, started: at(2) };
  const completed = Array.from({ length: newer }, (_, i) => {
    const n = 2 * (newer - i) + 1;
    return { ...base, id: 'done-' + n, session: 'short', state: 'completed', started_seq: n, started: at(n), ended: at(n + 1) };
  });
  let ended = false;
  let details = 0;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(input);
    const route = (init?.method ?? 'GET') + ' ' + pathname;
    const seq = 2 * newer + 2 + Number(ended);
    const snapshot = { store: 'st', seq };
    const turn = ended ? { ...old, state: 'completed', ended: at(seq) } : old;
    if (route === 'GET /api/v0/ons') return Response.json({ ons: [] });
    if (route === 'GET /api/v0/turns/old' && searchParams.get('session') === old.session) {
      details++;
      return Response.json({ ...snapshot, turn });
    }
    if (route === 'GET /api/v0/turns' && searchParams.get('limit') === '200') {
      // Only started turns count towards the limit. The queue leads the first page only.
      const before = searchParams.get('before');
      const older = [...completed, turn].filter((t) => before === null || t.started_seq < Number(before));
      const page = older.slice(0, 200);
      const next_before = older.length > page.length ? page[page.length - 1].started_seq : null;
      return Response.json({ ...snapshot, turns: before === null ? [waiting, ...page] : page, next_before });
    }
    throw new Error('Unexpected request: ' + route);
  });

  const client = new TurnsClient('http://cockpit.test', '');
  let queue!: QueueView;
  function Machines() {
    queue = useQueue(client)!;
    return <MachinesView runners={[]} error={null} queue={queue} />;
  }
  const { container } = await render(<Machines />);
  const rows = (label: string) =>
    [...container.querySelectorAll(`table[aria-label="${label}"] tbody tr`)].map((row) => row.getAttribute('data-turn'));
  function check(expected: string[]) {
    expect(queue.error).toBeNull();
    expect(rows('Waiting')).toEqual([waiting.id]);
    const working = queue.turns.filter((t) => t.state === 'working').map((t) => t.id);
    expect({ working, running: rows('Running') }).toEqual({ working: expected, running: expected });
  }
  const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(POLL_MS); });

  check([old.id]);
  const initialDetails = details;
  await poll();
  check([old.id]);
  if (newer >= 200) expect(details).toBeGreaterThan(initialDetails);
  ended = true;
  await poll();
  check([]);
});
