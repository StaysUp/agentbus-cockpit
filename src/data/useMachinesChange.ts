import { useEffect, useRef } from 'react';
import type { RunnerInfo } from '../types';

// useMachinesChange calls changed when what can run where may have changed since the
// form opened: a machine was added, came online or went, or reports other CLIs. The
// first list read is no change.
export function useMachinesChange(machines: readonly RunnerInfo[] | null | undefined, changed: () => void): void {
  const now = machines?.map((m) => [m.id, m.online, ...(m.harnesses ?? []).filter((h) => h.found).map((h) => h.name)].join(' ')).join('\n');
  const before = useRef(now);
  useEffect(() => {
    if (now === undefined || now === before.current) return;
    const first = before.current === undefined;
    before.current = now;
    if (!first) changed();
  }, [now]);
}
