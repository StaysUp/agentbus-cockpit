import { describe, expect, it } from 'vitest';
import { needsOf } from '../data/packages';

describe('what a package needs of a machine, by name', () => {
  const title = (r: { name?: string; version?: string; os?: string }) => needsOf({ runner: [{ how: 'How.', ...r }] })[0].title;

  it('names a thing, with the versions that will do', () => {
    expect(title({ name: 'codex' })).toBe('codex');
    expect(title({ name: 'claude', version: '>=2.1.300 <3' })).toBe('claude >=2.1.300 <3');
  });

  it('names an operating system as a person reads it', () => {
    expect(title({ os: 'linux' })).toBe('Linux');
    expect(title({ os: 'darwin' })).toBe('macOS');
    expect(title({ os: 'plan9' })).toBe('plan9');
  });
});
