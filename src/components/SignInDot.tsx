import React from 'react';
import { RunnerInfo, RunnerHarness, SavedAgent, SecretStatus } from '../types';
import { MODEL_KEYS, modelSecret } from '../data/modelKeys';
import { homeLoginOf, homeLoginState, loginOfAgent } from '../data/agentHome';
import { machinesFor } from '../data/machines';
import { Status } from './Icons';
import { harnessName } from '../words';

// What keeps a saved agent from running, as its one status mark: its sign-in,
// or a need of its package. Nothing is drawn when it can run. Nothing is
// blocked by it; a turn that cannot sign in is refused when it starts.
//
// On a plan, read the login its turns use on each machine, the tool's own or the
// one in the agent's home (GET /api/v0/runners). An agent on a key reads the secrets control keeps
// (GET /api/v0/secrets): its vendor's model/<vendor>.
export interface SignIn {
  ok: boolean;
  title: string;
}

// The vendor whose key an agent on access "api" uses, by its harness.
const apiKeyVendor: Record<string, string> = { claude: 'anthropic', codex: 'openai', agy: 'gemini' };

// keyVendorOf is the vendor whose model key an agent on a key uses:
// OpenRouter's, its harness's vendor on access "api", or a provider's own
// (access "xai"). Undefined for an agent on a plan.
export function keyVendorOf(agent: SavedAgent): string | undefined {
  if (agent.access === 'subscription') return undefined;
  if (agent.access === 'api') return apiKeyVendor[agent.harness];
  return agent.access && MODEL_KEYS[agent.access] ? agent.access : undefined;
}

// loginOf is a CLI's own sign-in on its machine as one word: yes, no,
// ineligible, or unknown when the service does not say.
export function loginOf(h: RunnerHarness): string {
  return h.login || 'unknown';
}

// ineligibleWords is a login of ineligible in plain words: signed in, with
// an account the vendor says cannot use the tool (agy and Google today).
export function ineligibleWords(harness: string): string {
  return `not eligible: verify this ${harness === 'agy' ? 'Google ' : ''}account`;
}

// cantCheck is whether a login is unknown because the tool has no status
// command: nothing can check it, which is not the same as not signed in.
export function cantCheck(h: RunnerHarness): boolean {
  return loginOf(h) === 'unknown' && h.reason === 'no_status_command';
}

// notReported is whether a machine has not yet reported a CLI: the runner
// probes its CLIs a few seconds after it starts, and until control holds
// that report nothing is known, which is not the same as not signed in. The
// one place this is decided: the API says it as reason not_reported on the
// CLI's row, and a machine with no report yet has no rows and no report
// time.
export function notReported(r: RunnerInfo, h: RunnerHarness | undefined): boolean {
  if (h) return loginOf(h) === 'unknown' && h.reason === 'not_reported';
  return !r.reported_at && !(r.harnesses?.length);
}

// usesOwnLogin is whether an access signs in with the tool's own login on
// the machine (an agent on a plan), rather than a key or nothing at all. An
// access the service marks not available is no login an agent can use.
export function usesOwnLogin(access: { kind: string; disabled?: boolean } | undefined): boolean {
  return access?.kind === 'subscription' && !access.disabled;
}

// OwnSignIn is what the machines report of one tool's own sign-in: online
// machines where it is signed in, installed but not, or ineligible; offline
// machines that have it; online machines still checking; and online machines
// whose sign-in cannot be checked.
export interface OwnSignIn {
  yes: string[];
  no: string[];
  ineligible: string[];
  checking: string[];
  unknown: string[];
  offline: string[];
}

// Of a saved agent, only the machines it can run on count: a login on another is
// of no use to it. A harness name alone asks about the tool's own login, as the
// agent form does.
export function ownSignIn(agent: SavedAgent | string, machines: RunnerInfo[] | null | undefined): OwnSignIn | undefined {
  if (!machines) return undefined;
  const harness = typeof agent === 'string' ? agent : agent.harness;
  const separate = typeof agent !== 'string' && loginOfAgent(agent) === 'home';
  const out: OwnSignIn = { yes: [], no: [], ineligible: [], checking: [], unknown: [], offline: [] };
  for (const r of typeof agent === 'string' ? machines : machinesFor(agent, machines)) {
    if (separate) {
      const login = homeLoginOf(r, agent);
      if (r.online) out[homeLoginState(login)].push(r.name);
      else if (login) out.offline.push(r.name);
      continue;
    }
    const h = r.harnesses?.find((x) => x.name === harness);
    if (!r.online) {
      if (h?.found) out.offline.push(r.name);
      continue;
    }
    if (notReported(r, h)) {
      out.checking.push(r.name);
      continue;
    }
    if (!h || (!h.found && !h.login)) continue;
    const l = loginOf(h);
    if (l === 'yes') out.yes.push(r.name);
    else if (l === 'no') out.no.push(r.name);
    else if (l === 'ineligible') out.ineligible.push(r.name);
    else if (h.found) out.unknown.push(r.name);
  }
  return out;
}

// signInOf is the sign-in of agent, or undefined when nothing can say yet: the
// machines or the secrets are not read (or the service keeps none), or the
// agent's access is neither a plan nor a model key.
export function signInOf(
  agent: SavedAgent,
  secrets: SecretStatus[] | null | undefined,
  machines?: RunnerInfo[] | null,
): SignIn | undefined {
  if (agent.access === 'subscription') {
    const own = ownSignIn(agent, machines);
    if (!own) return undefined;
    const tool = harnessName(agent.harness);
    const h = loginOfAgent(agent) === 'home' ? `${agent.name} (${tool})` : tool;
    if (own.yes.length > 0) return { ok: true, title: `${h} is logged in on ${own.yes.join(', ')}` };
    if (own.no.length > 0) return { ok: false, title: `${h} is not logged in on ${own.no.join(', ')}` };
    if (own.ineligible.length > 0) return { ok: false, title: `${h} on ${own.ineligible.join(', ')}: ${ineligibleWords(agent.harness)}` };
    if (own.checking.length > 0 || own.unknown.length > 0) return undefined;
    if (own.offline.length > 0) return { ok: false, title: `${h} has no online logged-in machine; ${own.offline.join(', ')} ${own.offline.length === 1 ? 'is' : 'are'} offline` };
    // No machine says either way: nothing to say.
    return undefined;
  }
  const vendor = keyVendorOf(agent);
  if (!vendor || !secrets) return undefined; // the one source; nothing to say until it is read
  const label = MODEL_KEYS[vendor].label;
  const st = secrets.find((s) => s.name === modelSecret(vendor));
  if (st?.set && st.unusable) return { ok: false, title: `${label} cannot be used: set it again in Models` };
  if (st?.set) return { ok: true, title: `${label} is set` };
  return { ok: false, title: `${label} is not set: add it in Models` };
}

// AgentStatus is that mark. onOpen goes to where a sign-in is put right:
// Machines for a plan, Models for a key.
export const AgentStatus: React.FC<{ agent: SavedAgent; signIn: SignIn | undefined; onOpen?: () => void }> = ({ agent, signIn, onOpen }) => {
  const sign = signIn && !signIn.ok ? signIn.title : undefined;
  const need = agent.ready === false ? agent.why || 'Not ready' : undefined;
  if (!sign && !need) return null;
  return <Status state="needs" reason={[sign, need].filter(Boolean).join('. ')} onOpen={sign ? onOpen : undefined} />;
};
