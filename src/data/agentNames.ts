import { harnessName, isHarness } from '../words';

// How every screen names an agent: by its name in the list of agents, else by
// the name it had when it was last known, else as a removed agent. Never by its
// id. An id that is a harness's own name (an old default agent's, a command's)
// is named as the harness.
export const REMOVED_AGENT = 'removed agent';
// Said while the list is not read, when nothing better is known.
const SOME_AGENT = 'an agent';

const AGENT_ID = /^a_[0-9a-f]{16}$/;

type Named = { id: string; name: string };
export type AgentNameMemory = Map<string, string>;

export interface AgentNames {
  // Its name, when one is known.
  known: (id: string | undefined) => string | undefined;
  // Whether it is a saved agent that is in the list no more. Never true before the
  // list is read whole.
  gone: (id: string | undefined) => boolean;
  // What to call it. harness: the tool it ran on, said only while the list is not
  // read.
  of: (id: string | undefined, harness?: string) => string;
  // The same for a text a person wrote where an agent is named: a name stays.
  written: (text: string) => string;
}

// listed: the agents as they were last read, undefined before that. before: the
// names agents had. whole: that list is up to date, so an agent not in it is gone.
// isMissing: whether the service said it has no such agent. Given, one with no name known
// is gone only then: the list leaves out one the key may not read.
export function agentNames(listed: readonly Named[] | undefined, before?: ReadonlyMap<string, string>, whole = !!listed, isMissing?: (id: string) => boolean): AgentNames {
  const known = (id: string | undefined) => (id ? listed?.find((a) => a.id === id)?.name.trim() || before?.get(id) || undefined : undefined);
  const gone = (id: string | undefined) => !!id && whole && !isHarness(id) && !listed?.some((a) => a.id === id) && (!isMissing || !!known(id) || isMissing(id));
  const of = (id: string | undefined, harness?: string) => {
    if (id) {
      const name = known(id);
      if (name) return name;
      if (isHarness(id) || id === harness) return harnessName(id);
      if (gone(id)) return REMOVED_AGENT;
    }
    return harness ? harnessName(harness) : SOME_AGENT;
  };
  return { known, gone, of, written: (text) => (known(text) || AGENT_ID.test(text) ? of(text) : text) };
}

// The names seen in the list while the page is open, for an agent removed since.
// In memory only: nothing is kept in the browser.
export function rememberAgentNames(agents: readonly Named[], memory: AgentNameMemory): void {
  for (const agent of agents) {
    const name = agent.name?.trim();
    if (agent.id && name) memory.set(agent.id, name);
  }
}
