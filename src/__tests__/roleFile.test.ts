// The role file parser: the name and description in a markdown file's front
// matter, for any file that has them, and a clear error when it cannot.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRoleFile, parseRoleFile } from '../data/roleFile';

const fm = (body: string) => `---\n${body}\n---\n\n# A role\n`;

describe('parseRoleFile', () => {
  it('reads name and description from the front matter', () => {
    expect(parseRoleFile(fm('name: Reviewer\ndescription: Reads diffs and finds what would break.'))).toEqual({
      name: 'Reviewer',
      description: 'Reads diffs and finds what would break.',
    });
  });

  it('leaves other keys alone, whatever their shape', () => {
    const text = fm(['name: Reviewer', 'description: Reads diffs', 'color: blue', 'tools:', '  - read', '  - grep', 'meta:', '  owner: me'].join('\n'));
    expect(parseRoleFile(text)).toEqual({ name: 'Reviewer', description: 'Reads diffs' });
  });

  it('understands quotes and a trailing comment', () => {
    expect(parseRoleFile(fm(`name: "Reviewer: the second"\ndescription: 'It reads # diffs'`))).toEqual({
      name: 'Reviewer: the second',
      description: 'It reads # diffs',
    });
    expect(parseRoleFile(fm('name: "Reviewer #1" # role\ndescription: \'Reads # diffs\' # note'))).toEqual({
      name: 'Reviewer #1',
      description: 'Reads # diffs',
    });
    expect(parseRoleFile(fm('name: Reviewer # the person\ndescription: Reads diffs'))).toEqual({
      name: 'Reviewer',
      description: 'Reads diffs',
    });
  });

  it('rejects unterminated quoted fields', () => {
    expect(() => parseRoleFile(fm('name: "Reviewer'))).toThrow(/closing quote/);
    expect(() => parseRoleFile(fm("description: 'Reads diffs"))).toThrow(/closing quote/);
    expect(() => parseRoleFile(fm('name: "Reviewer" trailing'))).toThrow(/Unexpected text/);
  });

  it('reads a | or > block as a description', () => {
    expect(parseRoleFile(fm('name: Reviewer\ndescription: |\n  Reads diffs.\n  Finds what would break.'))).toEqual({
      name: 'Reviewer',
      description: 'Reads diffs.\nFinds what would break.',
    });
    expect(parseRoleFile(fm('name: Reviewer\ndescription: >-\n  Reads diffs.\n  Finds what would break.'))).toEqual({
      name: 'Reviewer',
      description: 'Reads diffs. Finds what would break.',
    });
  });

  it('works with CRLF, a BOM, and a ... closing line', () => {
    expect(parseRoleFile('\uFEFF---\r\nname: Reviewer\r\ndescription: Reads diffs\r\n...\r\nbody')).toEqual({
      name: 'Reviewer',
      description: 'Reads diffs',
    });
  });

  it('fills what is there when one field is missing', () => {
    expect(parseRoleFile(fm('name: Reviewer'))).toEqual({ name: 'Reviewer', description: undefined });
    expect(parseRoleFile(fm('description: Reads diffs'))).toEqual({ name: undefined, description: 'Reads diffs' });
  });

  it('says what is wrong when there is no front matter', () => {
    expect(() => parseRoleFile('# A role\n\nNo front matter.')).toThrow(/starts with ---/);
  });

  it('says what is wrong when the front matter never closes', () => {
    expect(() => parseRoleFile('---\nname: Reviewer\n')).toThrow(/no closing ---/);
  });

  it('says what is wrong when neither field is there', () => {
    expect(() => parseRoleFile(fm('color: blue'))).toThrow(/no name or description/);
  });

  it('does not crash on a malformed line: it reads the fields it can', () => {
    expect(parseRoleFile(fm('name: Reviewer\nnot yaml at all\ndescription: Reads diffs'))).toEqual({
      name: 'Reviewer',
      description: 'Reads diffs',
    });
  });
});

describe('fetchRoleFile', () => {
  const reply = (text: string, status = 200) => ({ ok: status >= 200 && status < 300, status, statusText: status === 200 ? 'OK' : 'Not Found', text: async () => text });

  afterEach(() => vi.unstubAllGlobals());

  it('reads a role file from any http(s) link', async () => {
    const fetch = vi.fn(async () => reply(fm('name: Reviewer\ndescription: Reads diffs')));
    vi.stubGlobal('fetch', fetch);
    expect(await fetchRoleFile(' https://example.com/roles/reviewer.md ')).toEqual({ name: 'Reviewer', description: 'Reads diffs' });
    expect(fetch).toHaveBeenCalledWith('https://example.com/roles/reviewer.md');
  });

  it('refuses something that is not a link', async () => {
    await expect(fetchRoleFile('reviewer.md')).rejects.toThrow(/http/);
  });

  it('says when a link opened a web page instead of the file', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply('<!doctype html><html><body>the file page</body></html>')));
    await expect(fetchRoleFile('https://example.com/roles/reviewer.md')).rejects.toThrow(/raw link/);
  });

  it('shows the answer when the link cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply('', 404)));
    await expect(fetchRoleFile('https://example.com/roles/reviewer.md')).rejects.toThrow(/404 Not Found/);
  });

  it('says which host could not be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    await expect(fetchRoleFile('https://example.com/roles/reviewer.md')).rejects.toThrow(/example\.com.*offline/);
  });
});
