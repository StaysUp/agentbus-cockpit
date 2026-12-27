import React from 'react';
import { PlanReading, RunnerInfo, SavedAgent, SubscriptionList, SubscriptionState } from '../types';

// How much of an agent's own plan is left, as one quiet bar and one line.
// The bar is the longest window (such as the week), with its words in the
// bar's tooltip; the line is the shortest (such as "5h · 62% left
// · 14:20"). With one window, only the bar shows. It comes from the
// subscription control keeps for the agent's harness (GET
// /api/v0/subscriptions, usage), which the vendor reports on each model
// reply: claude and codex do. An agent with no reading yet shows nothing.

// usageOf is what agent's plan shows: planOf of its harness, or undefined when
// there is none.
export function usageOf(
  agent: SavedAgent,
  subs: SubscriptionList | null | undefined,
  runners: RunnerInfo[] | null | undefined,
  now: Date = new Date()
): PlanReading[] | undefined {
  if (agent.access !== 'subscription' || !subs) return undefined;
  // Since 0.6.11 a plan turn uses the tool's own login and connected is
  // absent; a service before it says false for a subscription not connected.
  return planOf(subs.subscriptions.find((s) => s.harness === agent.harness && s.connected !== false), runners, now);
}

// planOf is one tool's plan, one reading per window length, shortest first
// (a window of unknown length stands alone, last), or undefined when there is
// none. Two runners may read one account or two, and not every tool names
// its account. So a reading that is stale (below) gives way to a newer one of
// its window, whichever runner read that; and of those left, each length
// shows the one with the least left. A reading whose window has reset since is left out: it says nothing
// about now. So is a reading whose runner is not listed, and every reading
// that names a runner while the list is not known (not read yet, or its read
// failed): nothing says it still holds.
export function planOf(
  sub: SubscriptionState | undefined,
  runners: RunnerInfo[] | null | undefined,
  now: Date
): PlanReading[] | undefined {
  const listed = new Set(runners?.map((r) => r.id));
  const current = (sub?.usage ?? []).filter((p) => (!p.runner || listed.has(p.runner)) && !isReset(p, now));
  // A reading with no number says nothing, so it replaces no known one.
  const newest = pick(current, (p) => JSON.stringify([p.runner, p.window]), (p, q) => {
    const known = percentLeft(p) !== undefined;
    if (known !== (percentLeft(q) !== undefined)) return known;
    return new Date(p.read_at).getTime() > new Date(q.read_at).getTime();
  });
  const newer = (p: PlanReading, q: PlanReading) =>
    q.window === p.window && percentLeft(q) !== undefined && new Date(q.read_at).getTime() > new Date(p.read_at).getTime();
  const holds = newest.filter((p) => !stale(p, now) || !newest.some((q) => newer(p, q)));
  const least = pick(holds, (p) => p.window_minutes || p.window, (p, q) => (percentLeft(p) ?? Infinity) < (percentLeft(q) ?? Infinity));
  if (least.length === 0) return undefined;
  const len = (p: PlanReading) => p.window_minutes || Infinity;
  return least.sort((a, b) => len(a) - len(b));
}

// pick keeps one reading per key: the one no other of its key is better than.
function pick(list: PlanReading[], key: (p: PlanReading) => string | number, better: (p: PlanReading, q: PlanReading) => boolean): PlanReading[] {
  const kept = new Map<string | number, PlanReading>();
  for (const p of list) {
    const q = kept.get(key(p));
    if (!q || better(p, q)) kept.set(key(p), p);
  }
  return [...kept.values()];
}

// windowLabel names a window by its length: "5-hour limit", "Weekly limit".
export function windowLabel(p: PlanReading): string {
  const m = p.window_minutes;
  if (!m) return `${p.window} limit`;
  if (m === 7 * 24 * 60) return 'Weekly limit';
  if (m % (24 * 60) === 0) return `${m / (24 * 60)}-day limit`;
  if (m % 60 === 0) return `${m / 60}-hour limit`;
  return `${m}-minute limit`;
}

// percentLeft is what is left of the window, 0 to 100, whole, or undefined
// when the reading carries no number for it: unknown, never full.
export function percentLeft(p: PlanReading): number | undefined {
  const used: unknown = p.used_percent;
  if (typeof used !== 'number' || !Number.isFinite(used)) return undefined;
  return Math.max(0, Math.min(100, Math.round(100 - used)));
}

// leftWords is what is left as the line says it: "62% left", or "unknown".
function leftWords(left: number | undefined): string {
  return left === undefined ? 'unknown' : `${left}% left`;
}

const hm = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

// when is a time as the line says it: "14:20" today, "Fri 14:20" within a
// week, else "Nov 21".
export function when(d: Date, now: Date): string {
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(d) - day(now)) / 86400000);
  if (days === 0) return hm(d);
  if (Math.abs(days) < 7) return `${d.toLocaleDateString([], { weekday: 'short' })} ${hm(d)}`;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

// isReset says the reading's window has reset since it was read: its reset
// time, which the vendor sent with it, has passed. What was used then no
// longer counts; what was used since is not known until the next model reply
// on the subscription brings a new reading, so the old one is not shown.
export function isReset(p: PlanReading, now: Date): boolean {
  return !!p.resets_at && new Date(p.resets_at).getTime() <= now.getTime();
}

// stale says the reading may no longer hold: it is older than a tenth of its
// window (an hour when the length is unknown).
// No model call on the subscription since then would have updated it.
export function stale(p: PlanReading, now: Date): boolean {
  const span = (p.window_minutes || 600) * 60000;
  return now.getTime() - new Date(p.read_at).getTime() > span / 10;
}

// planLine is the line under the bar.
export function planLine(p: PlanReading, now: Date): string {
  const parts = [windowLabel(p), leftWords(percentLeft(p))];
  if (p.resets_at && new Date(p.resets_at).getTime() > now.getTime()) parts.push(`resets ${when(new Date(p.resets_at), now)}`);
  if (stale(p, now)) parts.push(`as of ${when(new Date(p.read_at), now)}`);
  return parts.join(' · ');
}

// shortLabel names a window in a few letters: "5h", "7d", "30m".
export function shortLabel(p: PlanReading): string {
  const m = p.window_minutes;
  if (!m) return p.window;
  if (m % (24 * 60) === 0) return `${m / (24 * 60)}d`;
  if (m % 60 === 0) return `${m / 60}h`;
  return `${m}m`;
}

// shortLine is the line under the bar, short enough for one line:
// "5h · 62% left · 14:20", the time being when it resets. The full words,
// "as of" included, are its tooltip (planLine).
export function shortLine(p: PlanReading, now: Date): string {
  const parts = [shortLabel(p), leftWords(percentLeft(p))];
  if (p.resets_at && new Date(p.resets_at).getTime() > now.getTime()) parts.push(when(new Date(p.resets_at), now));
  return parts.join(' · ');
}

export const PlanUsage: React.FC<{ usage: PlanReading[] | undefined; now?: Date }> = ({ usage, now = new Date() }) => {
  if (!usage || usage.length === 0) return null;
  const shortest = usage[0];
  const longest = usage[usage.length - 1];
  const left = percentLeft(longest);
  const words = planLine(longest, now);
  // The bar's colour is the tightest known limit as it stands now: red at 5%
  // left or less in any window, yellow at 20% or less. A window whose use is
  // not known (no number) does not count. A bar
  // whose own window is not known shows no fill and says "unknown".
  const known = usage.map(percentLeft).filter((n): n is number => n !== undefined);
  const least = known.length > 0 ? Math.min(...known) : undefined;
  const tone = least === undefined ? '' : least <= 5 ? ' out' : least <= 20 ? ' low' : '';
  return (
    <>
      <span
        className={`quota${left === undefined ? ' unknown' : tone}`}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={left}
        aria-valuetext={left === undefined ? 'unknown' : undefined}
        aria-label={words}
        title={words}
      >
        {left !== undefined && <i style={{ width: `${left}%` }} />}
      </span>
      {usage.length > 1 && <span className="q-l plan-line" title={planLine(shortest, now)}>{shortLine(shortest, now)}</span>}
    </>
  );
};
