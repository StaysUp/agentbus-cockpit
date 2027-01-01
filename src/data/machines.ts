import type { RunnerInfo, SavedAgent } from '../types';

// The words for why a login is unknown.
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

// The machines agent can run on, wherever a person picks one for it. The service
// says which it cannot run on; with none said, or no agent, every one is.
export const machinesFor = <M extends Pick<RunnerInfo, 'id'>>(agent: SavedAgent | undefined, machines: readonly M[]): M[] =>
  machines.filter((m) => !agent?.cannot_run_on?.some((c) => c.machine === m.id));

// Why agent can run on none of machines, in the service's words: each machine's own.
export const whyOnNone = (agent: SavedAgent | undefined, machines: readonly Pick<RunnerInfo, 'id'>[]): string[] =>
  machines.length > 0 && machinesFor(agent, machines).length === 0
    ? machines.flatMap((m) => agent?.cannot_run_on?.find((c) => c.machine === m.id)?.why ?? [])
    : [];

// Why nothing can run now, in the service's words: what it says of each machine, while
// none is online. Empty while one is, and from a service before 0.8.1.
export const whyNoneRuns = (machines: readonly RunnerInfo[] | null | undefined): string[] =>
  machines?.some((m) => m.online) ? [] : (machines ?? []).flatMap((m) => m.not_running ?? []);

// Whether there is more than one machine to tell apart: those listed, and those
// the turns name, as one that was removed.
export function manyMachines(runners: Listed, named: ReadonlySet<string>): boolean {
  const ids = new Set(named);
  for (const r of runners ?? []) ids.add(r.id);
  return ids.size > 1;
}
