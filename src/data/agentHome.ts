// An agent's home (0.7.1): whose setup its turns use. person is the person's own;
// agent is a home of the agent's own. AgentBus decides it when the agent is made,
// and it stays. The cockpit only reads it.
import { AgentFields, AgentHome, AgentLogin, RunnerHomeLogin, RunnerInfo, SavedAgent } from '../types';

// The home a saved agent has. An agent from a service without the field,
// or with a value this build does not know, reads as the person's.
export const agentHome = (a: Pick<SavedAgent, 'home'> | undefined): AgentHome => (a?.home === 'agent' ? 'agent' : 'person');

// Which login the turns of a saved agent use: the tool's own on the machine, one kept
// in the agent's home there, or none, for an agent on a key. login says it for one made
// from 0.7.8 on. One saved before has no login, and its home says it.
export function loginOfAgent(a: Pick<SavedAgent, 'access' | 'home' | 'login'>): AgentLogin {
  if (a.access !== 'subscription') return 'none';
  return a.login ?? (agentHome(a) === 'agent' ? 'home' : 'machine');
}

// The same for what a form holds, before it is saved. AgentBus sets login from the
// harness and the access as it makes an agent, and again when an edit changes either:
// Claude Code keeps to the machine's login, any other tool has one in the agent's home.
export function loginToBe(f: Pick<AgentFields, 'harness' | 'access'>, edit?: SavedAgent): AgentLogin {
  if (edit && (!edit.login || (edit.harness === f.harness && edit.access === f.access))) return loginOfAgent({ ...edit, access: f.access });
  return loginOfAgent({ access: f.access, login: f.harness === 'claude' ? 'machine' : 'home' });
}

// One home may have been used with more than one tool. A missing probe
// says nothing about this login, even if the person's CLI is signed in.
export function matchesHomeLogin(a: SavedAgent, l: RunnerHomeLogin): boolean {
  return a.id === l.agent && a.harness === l.harness && agentHome(a) === 'agent';
}

export function homeLoginOf(r: RunnerInfo, a: SavedAgent): RunnerHomeLogin | undefined {
  return r.logins?.find((l) => matchesHomeLogin(a, l));
}

// Control decides freshness by its own clock and the home's probe interval.
export function homeLoginState(l?: RunnerHomeLogin): RunnerHomeLogin['login'] {
  if (!l || l.reason) return 'unknown';
  return l.login === 'yes' || l.login === 'no' ? l.login : 'unknown';
}
