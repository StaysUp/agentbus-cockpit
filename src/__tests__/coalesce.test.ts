import { afterEach, describe, expect, it, vi } from 'vitest';
import { coalesce } from '../data/coalesce';

afterEach(() => vi.useRealTimers());

// A read the test ends by hand.
function reader() {
  const ends: (() => void)[] = [];
  const read = vi.fn(() => new Promise<void>((end) => ends.push(end)));
  return { read, end: async () => { ends.shift()!(); await Promise.resolve(); await Promise.resolve(); } };
}

describe('coalesce: one read for many asks', () => {
  it('reads at once, then at most once per gap for the asks made meanwhile', async () => {
    vi.useFakeTimers();
    const r = reader();
    const c = coalesce(r.read, 500);
    c.ask();
    expect(r.read).toHaveBeenCalledTimes(1);
    await r.end();
    c.ask();
    c.ask();
    c.ask();
    expect(r.read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(r.read).toHaveBeenCalledTimes(2);
  });

  it('runs one read at a time: asks while one runs make one more after it', async () => {
    vi.useFakeTimers();
    const r = reader();
    const c = coalesce(r.read, 500);
    c.ask();
    c.ask();
    c.ask();
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.read).toHaveBeenCalledTimes(1);
    await r.end();
    expect(r.read).toHaveBeenCalledTimes(2);
    await r.end();
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.read).toHaveBeenCalledTimes(2);
  });

  it('a failed read is followed by the next ask as any other', async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => {
      throw new Error('no');
    });
    const c = coalesce(read, 500);
    c.ask();
    await vi.advanceTimersByTimeAsync(0);
    c.ask();
    await vi.advanceTimersByTimeAsync(500);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('starts no read once stopped', async () => {
    vi.useFakeTimers();
    const r = reader();
    const c = coalesce(r.read, 500);
    c.ask();
    await r.end();
    c.ask();
    c.stop();
    await vi.advanceTimersByTimeAsync(1000);
    c.ask();
    expect(r.read).toHaveBeenCalledTimes(1);
  });
});
