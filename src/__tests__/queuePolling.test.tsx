// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiOn, ApiTurn, QueueSource } from '../data/jobs';
import { POLL_MS, QueueView, useQueue } from '../data/useJobs';
import { render, unmountAll } from './helpers';

const turn = (state: ApiTurn['state']): ApiTurn => ({ id: 'T1', session: 's1', agent: 'claude', folder: '/work', state });
const on: ApiOn = { id: 'on_1', event: 'turn.completed', turn: 'c_1', session: 's1' };

async function open(src: QueueSource) {
  let view: QueueView | undefined;
  const Probe = () => {
    view = useQueue(src);
    return null;
  };
  const r = await render(<Probe />);
  return { view: () => view!, unmount: r.unmount };
}

const tick = () => act(async () => vi.advanceTimersByTimeAsync(POLL_MS));

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe('queue and ons polling', () => {
  it('updates turns while the ons request is still in flight', async () => {
    vi.useFakeTimers();
    let release!: (value: ApiOn[]) => void;
    const listOns = vi.fn(() => new Promise<ApiOn[]>((resolve) => { release = resolve; }));
    const listTurns = vi.fn(async () => [turn('working')]);
    const r = await open({ address: 'http://svc', listTurns, listOns, stop: async () => {} });

    expect(r.view().turnById('T1')?.state).toBe('working');
    expect(r.view().ons).toBeUndefined();
    listTurns.mockResolvedValue([turn('completed')]);
    await tick();
    expect(r.view().turnById('T1')?.state).toBe('completed');
    expect(listOns).toHaveBeenCalledTimes(1);

    await act(async () => release([on]));
    expect(r.view().ons).toEqual([on]);
    expect(r.view().turnById('T1')?.state).toBe('completed');
  });

  it('updates ons while the turns request is still in flight', async () => {
    vi.useFakeTimers();
    let release!: (value: ApiTurn[]) => void;
    const listTurns = vi.fn(() => new Promise<ApiTurn[]>((resolve) => { release = resolve; }));
    const listOns = vi.fn(async () => [on]);
    const r = await open({ address: 'http://svc', listTurns, listOns, stop: async () => {} });

    expect(r.view().ons).toEqual([on]);
    listOns.mockResolvedValue([]);
    await tick();
    expect(r.view().ons).toEqual([]);
    expect(listTurns).toHaveBeenCalledTimes(1);

    await act(async () => release([turn('working')]));
    expect(r.view().turnById('T1')?.state).toBe('working');
    expect(r.view().ons).toEqual([]);
  });

  it('retains the last good data for each read and recovers independently', async () => {
    vi.useFakeTimers();
    const listTurns = vi.fn(async () => [turn('working')]);
    const listOns = vi.fn(async () => [on]);
    const r = await open({ address: 'http://svc', listTurns, listOns, stop: async () => {} });

    listTurns.mockRejectedValue(new Error('turn list unavailable'));
    listOns.mockResolvedValue([]);
    await tick();
    expect(r.view().error).toBe('turn list unavailable');
    expect(r.view().turnById('T1')?.state).toBe('working');
    expect(r.view().ons).toEqual([]);

    listTurns.mockResolvedValue([turn('completed')]);
    listOns.mockRejectedValue(new Error('ons unavailable'));
    await tick();
    expect(r.view().error).toBeNull();
    expect(r.view().turnById('T1')?.state).toBe('completed');
    expect(r.view().ons).toEqual([]);

    listOns.mockResolvedValue([on]);
    await tick();
    expect(r.view().ons).toEqual([on]);
    r.unmount();
    const reads = [listTurns.mock.calls.length, listOns.mock.calls.length];
    await tick();
    expect([listTurns.mock.calls.length, listOns.mock.calls.length]).toEqual(reads);
  });
});
