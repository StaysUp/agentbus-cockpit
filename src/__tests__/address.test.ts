import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkConnection, normalizeAddress } from '../data/connection';

afterEach(() => vi.unstubAllGlobals());

describe('normalizeAddress', () => {
  it('adds http:// to an address typed as host:port', () => {
    expect(normalizeAddress('localhost:8787')).toBe('http://localhost:8787');
    expect(normalizeAddress('127.0.0.1:8787')).toBe('http://127.0.0.1:8787');
    expect(normalizeAddress(' 127.0.0.1:8787/ ')).toBe('http://127.0.0.1:8787');
  });

  it('keeps an address that names its scheme', () => {
    expect(normalizeAddress('http://localhost:8787/')).toBe('http://localhost:8787');
    expect(normalizeAddress('https://agentbus.example.test')).toBe('https://agentbus.example.test');
    expect(normalizeAddress('HTTP://[::1]:8787')).toBe('HTTP://[::1]:8787');
  });
});

describe('checkConnection', () => {
  it('asks the service at the address typed without a scheme', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({}), { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    await checkConnection({ address: normalizeAddress('localhost:8787'), token: 't' }, 'http://localhost:5173');
    expect(fetch).toHaveBeenCalledWith('http://localhost:8787/api/v0/sessions', expect.anything());
  });

  it.each(['ftp://localhost:8787', 'file:/tmp', 'mailto:a@b'])('refuses the scheme of %j without a request', async (typed) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const problem = await checkConnection({ address: normalizeAddress(typed), token: 't' }, 'http://localhost:5173');
    expect(problem).toBe('Start the address with http:// or https://.');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['', '/', 'ftp://', 'http://', 'localhost:99999'])('refuses the unreadable address %j without a request', async (typed) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const problem = await checkConnection({ address: normalizeAddress(typed), token: 't' }, 'http://localhost:5173');
    expect(problem).toBe('Enter the AgentBus address, such as http://127.0.0.1:8787.');
    expect(fetch).not.toHaveBeenCalled();
  });
});
