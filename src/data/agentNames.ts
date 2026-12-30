import { harnessName } from '../words';

// A session outlives its agent: once the agent is removed it leaves the
// saved list, and the session row carries only its id and harness — never
// the name it had. Remembering the names this browser has seen lets a
// removed agent's session keep showing that name instead of the raw id.
const KEY = 'agentbus.agentNames.v1';
const MAX = 200;

export type AgentNameStorage = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): AgentNameStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function readNames(storage: AgentNameStorage | undefined): Record<string, string> {
  if (!storage) return {};
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const names: Record<string, string> = {};
    for (const [id, name] of Object.entries(parsed)) {
      if (typeof name === 'string' && name.trim()) names[id] = name;
    }
    return names;
  } catch {
    return {};
  }
}

export function rememberAgentNames(
  agents: readonly { id: string; name: string }[],
  storage: AgentNameStorage | undefined = defaultStorage(),
): void {
  if (!storage || agents.length === 0) return;
  const names = readNames(storage);
  let changed = false;
  for (const agent of agents) {
    const name = agent.name?.trim();
    if (agent.id && name && names[agent.id] !== name) {
      names[agent.id] = name;
      changed = true;
    }
  }
  if (!changed) return;
  const entries = Object.entries(names).slice(-MAX);
  try {
    storage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Storage full or blocked: the harness fallback still applies.
  }
}

export function rememberedAgentName(
  id: string,
  storage: AgentNameStorage | undefined = defaultStorage(),
): string | undefined {
  return readNames(storage)[id];
}

// The name to show for an agent id: the saved agent's name while it exists,
// then the name it had before it was removed, then its harness. A raw
// agent id is never a name.
export function agentDisplayName(
  id: string,
  agents: readonly { id: string; name: string }[],
  harness?: string,
  storage: AgentNameStorage | undefined = defaultStorage(),
): string {
  const saved = agents.find((a) => a.id === id)?.name.trim();
  if (saved) return saved;
  const remembered = rememberedAgentName(id, storage);
  if (remembered) return remembered;
  if (harness) return harnessName(harness);
  return id.startsWith('agt_') ? 'an agent' : harnessName(id);
}
