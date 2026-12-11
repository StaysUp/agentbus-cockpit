// When a plan limit stops a turn (data/planLimit.ts): which limit it is, when
// it resets, and which other agents could carry on. Local times, so the line
// reads the same in every time zone.
import { describe, expect, it } from 'vitest';
import { continueRequest, limitStop, outOf } from '../data/planLimit';
import { PlanReading, SavedAgent, SubscriptionList } from '../types';

const now = new Date(2026, 11, 10, 10, 0);
const iso = (d: Date) => d.toISOString();
const minutes = (n: number) => new Date(now.getTime() + n * 60000);

const fiveHour = (over: Partial<PlanReading> = {}): PlanReading => ({
  window: '5h', window_minutes: 300, used_percent: 40, status: 'allowed',
  resets_at: iso(new Date(2026, 11, 10, 14, 20)), read_at: iso(minutes(-2)), ...over,
});
const weekly = (over: Partial<PlanReading> = {}): PlanReading => ({
  window: '7d', window_minutes: 10080, used_percent: 20, status: 'allowed',
  resets_at: iso(new Date(2026, 11, 14, 9, 0)), read_at: iso(minutes(-2)), ...over,
});

const claude: SavedAgent = { id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' };
const haiku: SavedAgent = { id: 'a_haiku', name: 'Claude Code · haiku', harness: 'claude', access: 'subscription', model: 'haiku' };
const codex: SavedAgent = { id: 'codex', name: 'Codex', harness: 'codex', access: 'subscription' };
const viaKey: SavedAgent = { id: 'a_key', name: 'Claude by key', harness: 'claude', access: 'api' };
const agents = [claude, haiku, codex, viaKey];

function subs(claudeUsage?: PlanReading[], codexUsage?: PlanReading[]): SubscriptionList {
  return {
    subscriptions: [
      { harness: 'claude', connected: true, expired: false, usage: claudeUsage },
      { harness: 'codex', connected: true, expired: false, usage: codexUsage },
    ],
    api_keys: { anthropic: { set: true } },
  };
}

const failed = { state: 'failed' as const, agentId: 'claude' };
// Both subscriptions are signed in on a machine: nothing here says otherwise,
// so signInOf has no machines to read and the agents count as available.
const stop = (turn: Parameters<typeof limitStop>[0], s: SubscriptionList | null) => limitStop(turn, agents, s, undefined, now);

describe('outOf', () => {
  it('is a window the vendor rejected, with its reset ahead', () => {
    const r = fiveHour({ status: 'rejected', used_percent: 100 });
    expect(outOf([weekly(), r], now)).toBe(r);
  });

  it('is a window used up even when the vendor sent no status', () => {
    const r = fiveHour({ status: undefined, used_percent: 101 });
    expect(outOf([r], now)).toBe(r);
  });

  it('is nothing for a window that still has plan left', () => {
    expect(outOf([fiveHour({ used_percent: 99 }), weekly()], now)).toBeUndefined();
  });

  it('is nothing once the window has reset, or when no reset is known', () => {
    expect(outOf([fiveHour({ status: 'rejected', resets_at: iso(minutes(-1)) })], now)).toBeUndefined();
    expect(outOf([fiveHour({ status: 'rejected', resets_at: undefined })], now)).toBeUndefined();
    expect(outOf(undefined, now)).toBeUndefined();
  });

  it('with two windows out, is the one that resets last', () => {
    const a = fiveHour({ status: 'rejected' });
    const b = weekly({ used_percent: 100 });
    expect(outOf([a, b], now)).toBe(b);
  });
});

describe('limitStop', () => {
  it('says which limit it is and when it resets', () => {
    const r = limitStop(failed, agents, subs([fiveHour({ status: 'rejected', used_percent: 100 })]), undefined, now);
    expect(r?.text).toBe('Claude Code has used its 5-hour limit. It resets 14:20.');
  });

  it('offers an agent on another plan, and not one on the same plan', () => {
    const r = stop(failed, subs([fiveHour({ status: 'rejected', used_percent: 100 })], [fiveHour({ window: 'primary', used_percent: 10 })]));
    // haiku is on the Claude plan that is used up; the key agent has no plan to run out of.
    expect(r?.options.map((a) => a.id)).toEqual(['codex', 'a_key']);
  });

  it('puts an agent known to have plan left before one with no reading, whatever the list order', () => {
    const out = [fiveHour({ status: 'rejected', used_percent: 100 })];
    const r = limitStop(failed, [claude, viaKey, codex], subs(out, [fiveHour({ window: 'primary', used_percent: 70 })]), undefined, now);
    expect(r?.options.map((a) => a.id)).toEqual(['codex', 'a_key']);
  });

  it('leaves out an agent whose own plan is also used up', () => {
    const out = [fiveHour({ status: 'rejected', used_percent: 100 })];
    const r = stop(failed, subs(out, [fiveHour({ window: 'primary', status: 'rejected', used_percent: 100 })]));
    expect(r?.options.map((a) => a.id)).toEqual(['a_key']);
  });

  it('says so when no other agent can carry on', () => {
    const out = [fiveHour({ status: 'rejected', used_percent: 100 })];
    const r = limitStop(failed, [claude, haiku], subs(out), undefined, now);
    expect(r?.text).toContain('has used its 5-hour limit');
    expect(r?.options).toEqual([]);
  });

  it('is nothing for a turn that is not a plan limit', () => {
    const s = subs([fiveHour()]);
    expect(stop(failed, s)).toBeUndefined();
    expect(stop({ ...failed, state: 'completed' }, subs([fiveHour({ status: 'rejected' })]))).toBeUndefined();
    expect(stop({ ...failed, stopped: true }, subs([fiveHour({ status: 'rejected' })]))).toBeUndefined();
    expect(stop(undefined, s)).toBeUndefined();
    expect(stop({ state: 'failed' }, s)).toBeUndefined();
    expect(stop(failed, null)).toBeUndefined();
  });

  it('is nothing for an agent on a key, which has no plan to run out of', () => {
    expect(stop({ state: 'failed', agentId: 'a_key' }, subs([fiveHour({ status: 'rejected' })]))).toBeUndefined();
  });
});

describe('continueRequest', () => {
  const s = { agent: claude, reading: fiveHour({ status: 'rejected' }) };

  it('names the agent and the limit, and tells the new agent to look at the folder first', () => {
    expect(continueRequest(s)).toBe(
      'Claude Code started this work in this folder and stopped when its 5-hour limit ran out. Look at what is in the folder, then carry on.',
    );
  });

  it('carries the task the stopped turn was asked, cut when it is long', () => {
    expect(continueRequest(s, 'Fix the login test')).toContain('Its task was:\nFix the login test');
    const long = continueRequest(s, 'x'.repeat(2500));
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThan(2400);
  });
});
