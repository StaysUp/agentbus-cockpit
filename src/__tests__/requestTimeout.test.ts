import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { request, REQUEST_TIMEOUT_MS } from '../data/http';
import { LiveDataSource } from '../data/LiveDataSource';
import { TurnsClient } from '../data/jobs';
import { listFolder } from '../data/folderBrowse';

// A service that takes the connection and never answers (AUD-001): every
// request/response call to AgentBus gives up after REQUEST_TIMEOUT_MS with
// words the screen can show, instead of waiting forever.
const NO_ANSWER = `AgentBus did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds.`;
const BASE = 'http://cockpit.test';

function hung() {
  return vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => new Promise<Response>(() => {}));
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

// Headers come at once, then the body stalls. As with a real fetch, the body
// read stops with the signal's reason when the request is aborted.
function headersThenStall() {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"agents":['));
        init?.signal?.addEventListener('abort', () => c.error(init.signal!.reason));
      },
    });
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
}

// Starts p, then moves the fake clock past the limit; the rejection is
// caught before the clock moves so it is never unhandled.
async function afterLimit<T>(p: Promise<T>): Promise<unknown> {
  const outcome = p.then(
    () => 'answered',
    (err: unknown) => err
  );
  await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
  return outcome;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('request', () => {
  it('gives up when the service never answers', async () => {
    vi.stubGlobal('fetch', hung());
    const err = await afterLimit(request(`${BASE}/api/v0/agents`));
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe(NO_ANSWER);
  });

  it('aborts the hung request so the connection is let go', async () => {
    const fn = hung();
    vi.stubGlobal('fetch', fn);
    await afterLimit(request(`${BASE}/api/v0/agents`));
    const signal = fn.mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(true);
  });

  it('still waits just short of the limit', async () => {
    vi.stubGlobal('fetch', hung());
    let settled = false;
    request(`${BASE}/api/v0/agents`).then(
      () => (settled = true),
      () => (settled = true)
    );
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
  });

  it('returns the answer and leaves no timer behind', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ok: true })));
    const res = await request(`${BASE}/api/v0/agents`, { headers: { Accept: 'application/json' } });
    expect(await res.json()).toEqual({ ok: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('passes the caller init through', async () => {
    const fn = vi.fn(async () => json({}));
    vi.stubGlobal('fetch', fn);
    await request(`${BASE}/x`, { method: 'POST', headers: { A: '1' }, body: '{}' });
    const init = (fn.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ A: '1' });
    expect(init.body).toBe('{}');
  });

  it("keeps the caller's own cancel", async () => {
    const fn = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
        )
    );
    vi.stubGlobal('fetch', fn);
    const cancel = new AbortController();
    const p = request(`${BASE}/x`, { signal: cancel.signal });
    cancel.abort();
    const err = await p.catch((e: unknown) => e);
    expect((err as Error).name).toBe('AbortError');
    expect(vi.getTimerCount()).toBe(0);
  });

  // fetch settles at the headers; the body can still stall after them.
  it('gives up when the body stalls after the headers', async () => {
    vi.stubGlobal('fetch', headersThenStall());
    const err = await afterLimit(request(`${BASE}/api/v0/agents`).then((r) => r.json()));
    expect((err as Error).message).toBe(NO_ANSWER);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the caller's own cancel while the body is still coming", async () => {
    vi.stubGlobal('fetch', headersThenStall());
    const cancel = new AbortController();
    const p = request(`${BASE}/x`, { signal: cancel.signal }).then((r) => r.json());
    const outcome = p.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(0);
    cancel.abort();
    const err = await outcome;
    expect((err as Error).name).toBe('AbortError');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('every AgentBus request/response call has the limit', () => {
  it('LiveDataSource (approvals)', async () => {
    vi.stubGlobal('fetch', hung());
    const ds = new LiveDataSource({ baseUrl: BASE, token: 't' });
    expect(((await afterLimit(ds.listApprovals())) as Error).message).toBe(NO_ANSWER);
  });

  it('LiveDataSource (agents)', async () => {
    vi.stubGlobal('fetch', hung());
    const ds = new LiveDataSource({ baseUrl: BASE, token: 't' });
    expect(((await afterLimit(ds.listAgents())) as Error).message).toBe(NO_ANSWER);
  });

  it('TurnsClient (the queue poll)', async () => {
    vi.stubGlobal('fetch', hung());
    const tc = new TurnsClient(BASE, 't');
    expect(((await afterLimit(tc.listTurns())) as Error).message).toBe(NO_ANSWER);
  });

  it('TurnsClient (ons)', async () => {
    vi.stubGlobal('fetch', hung());
    const tc = new TurnsClient(BASE, 't');
    expect(((await afterLimit(tc.listOns())) as Error).message).toBe(NO_ANSWER);
  });

  it('LiveDataSource (agents), a body that stalls', async () => {
    vi.stubGlobal('fetch', headersThenStall());
    const err = await afterLimit(new LiveDataSource({ baseUrl: BASE }).listAgents());
    expect((err as Error).message).toBe(NO_ANSWER);
  });

  it("Export's Cancel stops a page whose body is still coming", async () => {
    vi.stubGlobal('fetch', headersThenStall());
    const cancel = new AbortController();
    const read = new LiveDataSource({ baseUrl: BASE }).getSessionEvents('c1', { signal: cancel.signal });
    const outcome = read.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(0);
    cancel.abort();
    expect(await outcome).toMatchObject({ name: 'AbortError' });
  });

  it('folder browse', async () => {
    vi.stubGlobal('fetch', hung());
    const http = { baseUrl: BASE, headers: {}, pollMs: 500, timeoutMs: 120_000 };
    expect(((await afterLimit(listFolder(http, {}))) as Error).message).toBe(NO_ANSWER);
  });
});
