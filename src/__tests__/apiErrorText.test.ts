// AUD-011: a refusal is shown in the API's own words, wherever it is read.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkConnection, exchangeSignInCode } from '../data/connection';
import { listFolder } from '../data/folderBrowse';
import { LiveDataSource } from '../data/LiveDataSource';

const BASE = 'http://cockpit.test';
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });
const answer = (res: () => Response) => vi.stubGlobal('fetch', vi.fn(async () => res()));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a refusal says the API's words", () => {
  it('reading the sessions', async () => {
    answer(() => json({ error: 'the store is being moved' }, 503));
    const src = new LiveDataSource({ baseUrl: BASE, token: 'tok' });
    await expect(src.getSessions()).rejects.toThrow('Failed to fetch sessions: the store is being moved');
    await expect(src.getSessions()).rejects.toMatchObject({ status: 503 });
  });

  it('checking the address and token, in JSON or as text, and the status alone only when it gave none', async () => {
    const c = { address: BASE, token: 'tok' };
    answer(() => json({ error: 'the store could not be opened' }, 500));
    expect(await checkConnection(c, BASE)).toBe(`AgentBus at ${BASE} answered 500: the store could not be opened`);
    answer(() => new Response('upstream went away', { status: 502 }));
    expect(await checkConnection(c, BASE)).toBe(`AgentBus at ${BASE} answered 502: upstream went away`);
    answer(() => new Response('', { status: 500 }));
    expect(await checkConnection(c, BASE)).toBe(`AgentBus at ${BASE} answered 500.`);
  });

  it('exchanging a sign-in link', async () => {
    answer(() => json({ error: 'this link was already used' }, 409));
    expect(await exchangeSignInCode(BASE, 'code')).toEqual({ error: `AgentBus at ${BASE} answered 409 to the sign-in link: this link was already used` });
  });

  it("browsing a folder, with the key's line that refused it", async () => {
    vi.useFakeTimers();
    answer(() => json({ error: 'refused by the key', rule: 'forbid folder.list' }, 403));
    const http = { baseUrl: BASE, headers: {}, pollMs: 1, timeoutMs: 1000 };
    await expect(listFolder(http, { path: '/' })).rejects.toThrow('refused by the key The line: forbid folder.list.');
  });
});
