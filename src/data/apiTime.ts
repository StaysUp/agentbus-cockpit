// AgentBus writes UTC times as Go RFC 3339 with trailing fraction zeros dropped
// (12:00:00Z, .1Z, .12Z). Padding fractions to nine digits makes code-unit
// order match nanosecond time order.
const FRAC_Z = /(?:\.(\d+))?Z$/;
const padTime = (t?: string) => (t ?? '').replace(FRAC_Z, (_, f = '') => `.${f.padEnd(9, '0')}Z`);

// Compares two AgentBus UTC timestamps oldest first (-1, 0, or 1).
// Missing or empty times sort first; equal instants return 0 so callers keep
// their own direction, tie-break, or stable input order.
export function compareApiTime(a?: string, b?: string): number {
  const x = padTime(a);
  const y = padTime(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
