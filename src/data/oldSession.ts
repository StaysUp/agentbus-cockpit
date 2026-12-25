// Whether an idle session is old. AgentBus removes no idle session by itself
// (his decision, 2026-12-23), so the Sessions list marks the old ones. After how
// many days is the cockpit's own setting, kept in this browser.

export const OLD_AFTER_DAYS = 7;
const KEY = 'agentbus.old-after-days';
const DAY_MS = 24 * 60 * 60 * 1000;

// The days as typed, when they are a number the setting takes: whole, 1 or more.
export function daysOf(text: string): number | null {
  const t = text.trim();
  return /^\d{1,5}$/.test(t) && Number(t) > 0 ? Number(t) : null;
}

// Storage can throw (private windows, blocked site data): then the default holds.
export function oldAfterDays(): number {
  try {
    return daysOf(localStorage.getItem(KEY) ?? '') ?? OLD_AFTER_DAYS;
  } catch {
    return OLD_AFTER_DAYS;
  }
}

export function setOldAfterDays(days: number): void {
  localStorage.setItem(KEY, String(days));
}

// What the mark of an old session says, by its last activity; null while it
// is not old, or when its last activity is not known. The caller leaves out a
// session with a turn running or waiting. A list reads the days once, for all
// its rows.
export function oldWord(last: string | undefined, now: number, after = oldAfterDays()): string | null {
  const days = Math.floor((now - Date.parse(last ?? '')) / DAY_MS);
  return days >= after ? `Old: no activity for ${days} days` : null;
}
