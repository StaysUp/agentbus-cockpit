import type { RunnerInfo } from '../types';

// The words for why a login, or a folder's report, is unknown.
const REASON: Record<string, string> = {
  not_reported: 'not reported yet',
  stale: 'stale',
  older_agentbus: 'older AgentBus',
  not_installed: 'not installed',
  no_status_command: 'no status command',
  no_answer: 'no clear answer',
};
export const reasonWords = (r?: string) => (r ? (REASON[r] ?? r.replace(/_/g, ' ')) : '');

type Listed = readonly Pick<RunnerInfo, 'id' | 'name'>[] | null | undefined;

// The name a person sees for a machine's id, on every screen: its name in GET
// /api/v0/runners. One that is not listed (it was removed, or the key may not
// read the list) keeps its id, whole.
export function machineName(id: string, runners: Listed): string {
  return runners?.find((r) => r.id === id)?.name || id;
}

// Whether there is more than one machine to tell apart: those listed, and those
// the turns name, as one that was removed.
export function manyMachines(runners: Listed, named: ReadonlySet<string>): boolean {
  const ids = new Set(named);
  for (const r of runners ?? []) ids.add(r.id);
  return ids.size > 1;
}
