import { PlanReading, RunnerInfo, SavedAgent, SubscriptionList, Turn } from '../types';
import { signInOf } from '../components/SignInDot';
import { leftNow, usageOf, when, windowLabel } from '../components/PlanUsage';

// When a plan limit stops a turn: say which limit it is and when it resets, and
// offer another agent with plan left to carry on.
//
// A session has one agent (0.6.14), and AgentBus refuses a message that names
// another (409). So "continue" is a new session in the same folder on the other
// agent, with its first message filled in for the person to read and send.
//
// The cockpit never sees why a turn failed: its error is the vendor's own
// words. It reads the agent's plan instead (GET /api/v0/subscriptions, usage,
// data/PlanUsage.tsx): a window the vendor rejected, or used up, whose reset is
// still ahead.

// outOf is the reading that stops the agent now, or undefined when none does:
// a window the vendor rejected or that is fully used, and not reset yet. With
// several, the one that resets last, since every one must clear before the
// agent can run.
export function outOf(readings: PlanReading[] | undefined, now: Date): PlanReading | undefined {
  let stop: PlanReading | undefined;
  for (const p of readings ?? []) {
    const used = p.status?.toLowerCase() === 'rejected' || p.used_percent >= 100;
    if (!used || !p.resets_at) continue;
    const reset = new Date(p.resets_at).getTime();
    if (reset <= now.getTime()) continue;
    if (!stop || reset > new Date(stop.resets_at!).getTime()) stop = p;
  }
  return stop;
}

export interface LimitStop {
  // The agent whose plan is used up, and the window that stops it.
  agent: SavedAgent;
  reading: PlanReading;
  // The line shown under the failed turn.
  text: string;
  // Other agents that can carry on, the one with the most plan left first.
  options: SavedAgent[];
}

// The most plan an agent has left in any window, 0 to 100; undefined when it
// has no reading (an agent on a key has none).
function planLeft(agent: SavedAgent, subs: SubscriptionList | null | undefined, now: Date): number | undefined {
  const usage = usageOf(agent, subs);
  return usage ? Math.min(...usage.map((p) => leftNow(p, now))) : undefined;
}

// limitStop says whether the turn ended because its agent's plan ran out,
// and who could carry on. Only a failed turn the person did not stop counts.
export function limitStop(
  turn: Pick<Turn, 'state' | 'stopped' | 'agentId'> | undefined,
  agents: SavedAgent[] | undefined,
  subs: SubscriptionList | null | undefined,
  machines: RunnerInfo[] | null | undefined,
  now: Date,
): LimitStop | undefined {
  if (!turn || turn.state !== 'failed' || turn.stopped || !turn.agentId || !agents) return undefined;
  const agent = agents.find((a) => a.id === turn.agentId);
  if (!agent) return undefined;
  const reading = outOf(usageOf(agent, subs), now);
  if (!reading) return undefined;
  const options = agents
    .filter((a) => a.id !== agent.id && a.harness !== 'shell')
    .filter((a) => !outOf(usageOf(a, subs), now))
    .filter((a) => signInOf(a, subs, machines)?.ok !== false)
    // Plan left, most first. An agent with no reading comes after those known
    // to have plan left.
    .map((a, i) => ({ a, i, left: planLeft(a, subs, now) }))
    .sort((x, y) => (y.left ?? -1) - (x.left ?? -1) || x.i - y.i)
    .map((x) => x.a);
  return {
    agent,
    reading,
    text: `${agent.name} has used its ${windowLabel(reading)}. It resets ${when(new Date(reading.resets_at!), now)}.`,
    options,
  };
}

// What the new session's first message says: the work another agent started
// and stopped. It carries only what the cockpit knows. The person reads it and
// sends it. The earlier agent's work in a copy is not in the new session's
// folder until it is applied, so the message says to look first.
export function continueRequest(stop: Pick<LimitStop, 'agent' | 'reading'>, task?: string): string {
  const lead = `${stop.agent.name} started this work in this folder and stopped when its ${windowLabel(stop.reading)} ran out. Look at what is in the folder, then carry on.`;
  const t = task?.trim();
  return t ? `${lead}\n\nIts task was:\n${t.length > 2000 ? `${t.slice(0, 2000)}…` : t}` : lead;
}
