import { describe, expect, it } from 'vitest';
import { turnOver } from '../data/turnState';

// The Result tab says "No reply yet." only while !turnOver(state) (#393):
// a reply can still arrive until the turn ends, however it ends.
describe('turnOver (#393)', () => {
  it('is false while a reply can still arrive', () => {
    expect(turnOver('submitted')).toBe(false);
    expect(turnOver('working')).toBe(false);
    expect(turnOver(undefined)).toBe(false);
  });

  it('is true once the turn has ended, with or without a reply', () => {
    expect(turnOver('completed')).toBe(true);
    expect(turnOver('failed')).toBe(true);
    expect(turnOver('canceled')).toBe(true);
  });
});
