import { afterEach, expect, it, vi } from 'vitest';
import { type ApiTurn, TurnsClient } from '../data/jobs';

const base = 'http://cockpit.test';
const list = '/api/v0/turns';
const before = (cursor: number) => `${list}?before=${cursor}&limit=200`;
const detail = (t: ApiTurn) => `${list}/${t.id}?session=${t.session}`;
const turn = (started_seq: number, state: ApiTurn['state'] = 'completed', session = 'main'): ApiTurn => ({
  id: 't_' + started_seq.toString(16).padStart(16, '0'), session, agent: 'claude', folder: '/w', state, started_seq,
});
const queued: ApiTurn = { id: 't_000000000000ffff', session: 'main', agent: 'claude', folder: '/w', state: 'submitted' };
const page = (seq: number, turns: ApiTurn[], next_before: number | null = null, store = 'st') =>
  Response.json({ store, seq, turns, next_before });
const one = (seq: number, turn: ApiTurn) => Response.json({ store: 'st', seq, turn });
const error = (status: number, error: string) => Response.json({ error }, { status });

// Each poll gets exactly these replies, once each, in any order. Keep the
// same public client across polls so a second walk of the history fails.
function queue() {
  const client = new TurnsClient(base, '');
  return async (head: Response, more: Record<string, Response> = {}) => {
    const pending = new Map(Object.entries({ [`${list}?limit=200`]: head, ...more }));
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      url.searchParams.sort();
      const path = url.pathname + url.search;
      const reply = pending.get(path);
      if (request.method !== 'GET' || url.origin !== base || !reply) throw new Error(`Unexpected ${request.method} ${path}`);
      pending.delete(path);
      return reply;
    });
    const rows = await client.listTurns();
    expect.soft([...pending.keys()], 'missing GETs').toEqual([]);
    expect(new Set(rows.map((t) => `${t.session}/${t.id}`)).size).toBe(rows.length);
    return rows;
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

it('keeps the queue and recent results on a single page without a cursor', async () => {
  const read = queue();
  const turns = [queued, turn(80), turn(60, 'working', 'other')];
  expect(await read(Response.json({ turns }))).toEqual(turns);
});

it('stops at the last first-page cursor without store or seq and refreshes older working turns', async () => {
  const read = queue();
  const active = turn(20, 'working');
  const head = (n: number, store?: string) => Response.json({ store, turns: [turn(n)], next_before: n });
  expect(await read(head(90), { [before(90)]: Response.json({ turns: [active] }) })).toEqual([turn(90), active]);
  const newer = turn(120, 'working');
  expect(await read(head(150), {
    [before(150)]: Response.json({ turns: [newer, turn(90)], next_before: 90 }),
    [detail(active)]: Response.json({ turn: active }),
  })).toEqual([turn(150), newer, active]);
  expect(await read(head(150), {
    [detail(newer)]: Response.json({ turn: newer }),
    [detail(active)]: error(404, 'No such turn'),
  })).toEqual([turn(150), newer]);
  // A store appearing or disappearing invalidates the cursor.
  for (const store of ['new', undefined]) {
    expect(await read(head(150, store), { [before(150)]: Response.json({ store, turns: [] }) })).toEqual([turn(150)]);
  }
});

it('does not fetch missing working turns by id when the first page is complete', async () => {
  const read = queue();
  const active = turn(20, 'working');
  expect(await read(page(100, [active]))).toEqual([active]);
  expect(await read(page(110, []))).toEqual([]);
});

it('follows next_before through short and empty pages and adds only older working turns', async () => {
  const read = queue();
  const head = [queued, turn(90)];
  const active = turn(20, 'working', 'other');
  // Policy can hide every row on a page while leaving its cursor intact.
  const rows = await read(page(100, head, 90), {
    [before(90)]: page(100, [], 50),
    [before(50)]: page(100, [turn(40), active]),
  });
  expect(rows).toEqual([...head, active]);
});

it('refreshes only the older session of two working turns with the same id', async () => {
  const read = queue();
  const current = turn(90, 'working');
  const older = { ...turn(30, 'working', 'other'), id: current.id };
  const first = await read(page(100, [current], 90), { [before(90)]: page(100, [turn(60), older]) });
  expect(first).toEqual([current, older]);

  const updated = { ...older, model_calls: 3 };
  const next = await read(page(110, [queued, current], 90), { [detail(older)]: one(110, { ...updated, prompt: 'private', reply: 'answer', output: 'output' }) });
  expect(next).toEqual([queued, current, updated]);
});

it('finds a new working turn behind 200 newer starts and stops at the previous snapshot', async () => {
  const read = queue();
  const anchor = turn(90);
  expect(await read(page(100, [anchor, turn(60)]))).toEqual([anchor, turn(60)]);

  const head = Array.from({ length: 200 }, (_, i) => turn(2190 - 10 * i));
  const active = turn(130, 'working', 'other');
  const rows = await read(page(2200, head, 200), {
    [before(200)]: page(2200, [turn(160), active, turn(110), anchor], 90),
  });
  expect(rows).toEqual([...head, active]);
});

it.each(['completed', '404'])('tracks a working turn pushed off the first page until %s', async (end) => {
  const read = queue();
  const active = turn(60, 'working', 'other');
  const anchor = turn(90);
  expect(await read(page(100, [anchor, active]))).toEqual([anchor, active]);

  const head = [turn(120), anchor];
  const updated = { ...active, model_calls: 2 };
  expect(await read(page(130, head, 90), { [detail(active)]: one(130, updated) })).toEqual([...head, updated]);
  const last = end === '404' ? error(404, 'No such turn') : one(140, { ...updated, state: 'completed' });
  expect(await read(page(140, head, 90), { [detail(active)]: last })).toEqual(head);
  expect(await read(page(150, head, 90))).toEqual(head);
});

it('rejects a failed page and retries the missing history on the next poll', async () => {
  const read = queue();
  const head = [turn(90)];
  const active = turn(30, 'working', 'other');
  await expect(read(page(100, head, 90), { [before(90)]: error(503, 'History unavailable') })).rejects.toThrow('History unavailable');
  expect(await read(page(110, head, 90), { [before(90)]: page(110, [active]) })).toEqual([...head, active]);
});

it.each([
  [{}, { store: 'st' }],
  [{}, { seq: 100 }],
  [{ store: 'st', seq: 100 }, { seq: 100 }],
  [{ store: 'st', seq: 100 }, { store: 'st' }],
])('rejects a change in page markers from %j to %j', async (first, next) => {
  const read = queue();
  await expect(read(Response.json({ ...first, turns: [turn(90)], next_before: 90 }), {
    [before(90)]: Response.json({ ...next, turns: [] }),
  })).rejects.toThrow(/while reading turns/);
});

it.each([
  { store: 'new', seq: 140 },
  { seq: 140 },
  { store: 'st' },
  {},
  { store: 'st', seq: 135 }, // Newer than the head, older than the second page.
])('rechecks a working turn when its completed detail contradicts the last page: %j', async (markers) => {
  const read = queue();
  const active = turn(60, 'working');
  const anchor = turn(90);
  expect(await read(page(100, [anchor, active]))).toEqual([anchor, active]);
  const head = [turn(120)];
  await expect(read(page(130, head, 120), {
    [before(120)]: page(140, [anchor], 90),
    [detail(active)]: Response.json({ ...markers, turn: turn(60) }),
  })).rejects.toThrow(/while reading turns/);
  expect(await read(page(150, head, 120), {
    [before(120)]: page(150, [anchor], 90),
    [detail(active)]: one(150, active),
  })).toEqual([...head, active]);
});

it('checks the sequence against earlier details in the same poll', async () => {
  const read = queue();
  const a = turn(70, 'working');
  const b = turn(60, 'working');
  await read(page(100, [a, b]));
  const head = [turn(90)];
  await expect(read(page(110, head, 90), {
    [detail(a)]: one(120, turn(70)),
    [detail(b)]: one(115, turn(60)),
  })).rejects.toThrow('Sequence went backwards');
  expect(await read(page(130, head, 90), {
    [detail(a)]: one(130, a),
    [detail(b)]: one(131, b),
  })).toEqual([...head, a, b]);
});

it('keeps tracking a working turn after a temporary detail error', async () => {
  const read = queue();
  const active = turn(60, 'working', 'other');
  const anchor = turn(90);
  expect(await read(page(100, [anchor, active]))).toEqual([anchor, active]);
  const head = [turn(120), anchor];
  await expect(read(page(130, head, 90), { [detail(active)]: error(503, 'Turn unavailable') })).rejects.toThrow('Turn unavailable');
  expect(await read(page(140, head, 90), { [detail(active)]: one(140, active) })).toEqual([...head, active]);
});

it.each([null, 60])('rejects a stale head without losing tracked turns (next_before: %s)', async (cursor) => {
  const read = queue();
  const active = turn(40, 'working');
  await read(page(100, [turn(60), active]));
  await expect(read(page(80, [turn(60, 'working')], cursor))).rejects.toThrow('Sequence went backwards');

  const head = [turn(110), turn(60)];
  expect(await read(page(120, head, 60), { [detail(active)]: one(120, active) })).toEqual([...head, active]);
});

it('forgets the previous store and searches the new one even at a lower seq', async () => {
  const read = queue();
  const previous = turn(90, 'working');
  expect(await read(page(100, [previous]))).toEqual([previous]);
  const active = turn(10, 'working', 'other');
  const rows = await read(page(50, [turn(40)], 40, 'new'), { [before(40)]: page(50, [active], null, 'new') });
  expect(rows).toEqual([turn(40), active]);
});
