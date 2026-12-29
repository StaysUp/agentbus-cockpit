// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkConnection, loadSaved, normalizeAddress, saveConnection, usesRemoteHttp } from '../data/connection';

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('normalizeAddress', () => {
  it('adds http:// to an address typed as host:port', () => {
    expect(normalizeAddress('localhost:8787')).toBe('http://localhost:8787');
    expect(normalizeAddress('127.0.0.1:8787')).toBe('http://127.0.0.1:8787');
    expect(normalizeAddress(' 127.0.0.1:8787/ ')).toBe('http://127.0.0.1:8787');
  });

  it('keeps an address that names its scheme', () => {
    expect(normalizeAddress('http://localhost:8787/')).toBe('http://localhost:8787');
    expect(normalizeAddress('https://agentbus.example.test')).toBe('https://agentbus.example.test');
    expect(normalizeAddress('HTTP://[::1]:8787')).toBe('http://[::1]:8787');
    expect(normalizeAddress('https://example.test/agentbus/')).toBe('https://example.test/agentbus');
    expect(normalizeAddress('https://example.test/a@b')).toBe('https://example.test/a@b');
  });

  it('leaves an empty address empty', () => {
    expect(normalizeAddress('')).toBe('');
    expect(normalizeAddress('  ')).toBe('');
  });
});

describe('usesRemoteHttp', () => {
  it.each([
    'HTTP://EXAMPLE.COM', 'example.test:8787/agentbus', 'http://127.example.test',
    'http://agentbus.localhost.example.test', '0.0.0.0:8787', 'http://[::]:8787',
  ])('warns for %j', (address) => {
    expect(usesRemoteHttp(address)).toBe(true);
  });

  it.each([
    'https://example.test', 'localhost:8787', 'localhost.:8787', 'agentbus.localhost:8787',
    'http://dev.agentbus.localhost.:8787', 'http://127.1:8787', 'http://[0:0:0:0:0:0:0:1]:8787',
    '', 'http://', 'http://127.0.0.256:8787', 'ftp://example.test',
  ])('does not warn for %j', (address) => {
    expect(usesRemoteHttp(address)).toBe(false);
  });
});

describe('checkConnection', () => {
  it('asks the service at the address typed without a scheme', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({}), { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    await checkConnection({ address: normalizeAddress('localhost:8787'), token: 't' }, 'http://localhost:5173');
    expect(fetch).toHaveBeenCalledWith('http://localhost:8787/api/v0/sessions', expect.anything());
  });

  it('asks the address it read, not the text it was given', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({}), { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    await checkConnection({ address: '127.0.0.1:8787', token: 't' }, 'http://localhost:5173');
    expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:8787/api/v0/sessions', expect.anything());
  });

  it('reads a saved address the same way', () => {
    saveConnection({ address: '127.0.0.1:8787', token: 't' });
    expect(loadSaved()).toEqual({ mode: 'live', connection: { address: 'http://127.0.0.1:8787', token: 't' } });
  });

  it.each([
    'ftp://localhost:8787', 'file:/tmp', 'mailto:a@b', 'ftp://',
    // One slash or none: fetch would read these as a path on the cockpit's own origin.
    'http:/127.0.0.1:8787', 'http:localhost:8787', 'https:/myhost:8787',
    // A scheme before a number is not a host and its port.
    'https:8443', 'http:8787', 'javascript:1', 'file:8080', 'ftp:8080',
    // These name a host called "http" or "https".
    'http//localhost:8787', 'http://http://localhost:8787', 'http://https:8443',
  ])('refuses the scheme of %j without a request', async (typed) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const problem = await checkConnection({ address: normalizeAddress(typed), token: 't' }, 'http://localhost:5173');
    expect(problem).toBe('Start the address with http:// or https://.');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    '', '/', '/api', '//myhost:8787', 'http://', 'http:///api', 'localhost:99999',
    '8787', '1:8787', 'http://8787/',
    'https\t://x', 'http://local\nhost:8787', 'http://my host:8787', 'http://localhost\u0000:8787',
    'http://localhost:8787?x=1', 'http://localhost:8787/#x', 'http://user:pass@localhost:8787', 'user@localhost:8787',
    '8787?', '8787\\x', 'http://localhost:8787?', 'http://localhost:8787#', '@localhost:8787', 'http://%6cocalhost:8787',
  ])('refuses the unreadable address %j without a request', async (typed) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const problem = await checkConnection({ address: normalizeAddress(typed), token: 't' }, 'http://localhost:5173');
    expect(problem).toBe('Enter the AgentBus address, such as http://127.0.0.1:8787.');
    expect(fetch).not.toHaveBeenCalled();
  });
});
