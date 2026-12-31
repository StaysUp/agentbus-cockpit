import { harnessName, isHarness } from '../words';

// How every screen names an agent: by its name in the list of agents, else by
// the name it had when it was last known. Never by its id. With no name it is a
// removed agent only where the service shows that it was removed: a key sees its
// own work, and an agent it does not see is answered as one that is not there. So
// one that is only not listed is named by its tool, else "an agent". An id that is a harness's own name (an old default agent's, a command's)
// is named as the harness.
export const REMOVED_AGENT = 'removed agent';
// Said when nothing better is known.
const SOME_AGENT = 'an agent';

const AGENT_ID = /^a_[0-9a-f]{16}$/;

type Named = { id: string; name: string };
export type AgentNameMemory = Map<string, string>;

export interface AgentNames {
  // Its name, when one is known.
  known: (id: string | undefined) => string | undefined;
  // Whether it is a saved agent that is not in the list: it was removed, or the key
  // does not see it. Never true before the list is read whole.
  unlisted: (id: string | undefined) => boolean;
  // Whether it is one of those and the service shows that it was removed.
  gone: (id: string | undefined) => boolean;
  // What to call it. harness: the tool it ran on, said when no name is known and it
  // is not known to be removed.
  of: (id: string | undefined, harness?: string) => string;
  // The same for a text a person wrote where an agent is named: a name stays.
  written: (text: string) => string;
}

// What shows that an agent was removed. seesAll: the key is a root key, which sees
// every agent, so one that is not listed is not there. removed: the agents the
// service says were removed (saidRemoved).
export interface RemovedProof {
  seesAll?: boolean;
  removed?: ReadonlySet<string>;
}

// The agents whose session says, in the service's words (its why), that its agent
// was removed. It says so of a session another key shares too.
export const saidRemoved = (rows: readonly { agent_id?: string; why?: string }[]): string[] => [
  ...new Set(rows.flatMap((s) => (s.agent_id && s.why?.startsWith("This session's agent was removed") ? [s.agent_id] : []))),
];

// listed: the agents as they were last read, undefined before that. before: the
// names agents had. whole: that list is up to date.
export function agentNames(
  listed: readonly Named[] | undefined,
  before?: ReadonlyMap<string, string>,
  whole = !!listed,
  { seesAll, removed }: RemovedProof = {}
): AgentNames {
  const known = (id: string | undefined) => (id ? listed?.find((a) => a.id === id)?.name.trim() || before?.get(id) || undefined : undefined);
  const unlisted = (id: string | undefined) => !!id && whole && !isHarness(id) && !listed?.some((a) => a.id === id);
  const gone = (id: string | undefined) => unlisted(id) && (!!seesAll || !!removed?.has(id!));
  const of = (id: string | undefined, harness?: string) => {
    if (id) {
      const name = known(id);
      if (name) return name;
      if (isHarness(id) || id === harness) return harnessName(id);
      if (gone(id)) return REMOVED_AGENT;
    }
    return harness ? harnessName(harness) : SOME_AGENT;
  };
  return { known, unlisted, gone, of, written: (text) => (known(text) || AGENT_ID.test(text) ? of(text) : text) };
}

// The names seen in the list while the page is open, for an agent removed since.
// In memory only: nothing is kept in the browser.
export function rememberAgentNames(agents: readonly Named[], memory: AgentNameMemory): void {
  for (const agent of agents) {
    const name = agent.name?.trim();
    if (agent.id && name) memory.set(agent.id, name);
  }
}
