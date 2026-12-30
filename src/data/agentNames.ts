import { harnessName } from '../words';

// A session outlives its agent: once the agent is removed it leaves the
// saved list, and the session row carries only its id and harness — never
// the name it had. Remembering the names seen while the page is open lets
// a removed agent's session keep showing that name instead of the raw id.
// In memory only: nothing is kept in the browser.
const MAX = 200;
const seen = new Map<string, string>();

export type AgentNameMemory = Map<string, string>;

export function rememberAgentNames(
  agents: readonly { id: string; name: string }[],
  memory: AgentNameMemory = seen,
): void {
  for (const agent of agents) {
    const name = agent.name?.trim();
    if (agent.id && name) memory.set(agent.id, name);
  }
  while (memory.size > MAX) {
    const oldest = memory.keys().next().value;
    if (oldest === undefined) break;
    memory.delete(oldest);
  }
}

export function rememberedAgentName(
  id: string,
  memory: AgentNameMemory = seen,
): string | undefined {
  return memory.get(id);
}

// The name to show for an agent id: the saved agent's name while it exists,
// then the name it had before it was removed, then its harness. A raw
// agent id is never a name.
export function agentDisplayName(
  id: string,
  agents: readonly { id: string; name: string }[],
  harness?: string,
  memory: AgentNameMemory = seen,
): string {
  const saved = agents.find((a) => a.id === id)?.name.trim();
  if (saved) return saved;
  const remembered = rememberedAgentName(id, memory);
  if (remembered) return remembered;
  if (harness) return harnessName(harness);
  return id.startsWith('agt_') ? 'an agent' : harnessName(id);
}
