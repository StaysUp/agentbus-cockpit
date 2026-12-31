import { STATE } from '../words';

// A turn's state, with A2A's names (his decisions, 2026-12-08). Only AgentBus
// sets it; an agent never does (an agent with a question asks it in its
// reply). The API sends
// them on each turn (GET /api/v0/turns, /sessions/{id}/turns, /turns/{id})
// and, for display only, the latest turn's state on each session row.
//
//   submitted  asked, not started yet
//   working    its agent is at work
//   completed  ended well
//   failed     ended with an error
//   canceled   someone stopped it
//
export const TURN_STATES = [
  'submitted',
  'working',
  'completed',
  'failed',
  'canceled',
] as const;

export type TurnState = (typeof TURN_STATES)[number];

// The state a service sent. Undefined when it sent none or one the cockpit does
// not know.
export function turnState(v: unknown): TurnState | undefined {
  return (TURN_STATES as readonly unknown[]).includes(v) ? (v as TurnState) : undefined;
}

// The turn is over: nothing more runs for it.
const OVER: ReadonlySet<string> = new Set<TurnState>(['completed', 'failed', 'canceled']);

export function turnOver(s: string | undefined): boolean {
  return !!s && OVER.has(s);
}

// The turn's agent is at work on it now.
export function turnAtWork(s: string | undefined): boolean {
  return s === 'working';
}

// The word for each state, on screen (words.ts STATE): the tooltip of the
// status icon, and the state in turn views.
const WORDS: Record<TurnState, string> = STATE;

export function stateWord(s: TurnState): string {
  return WORDS[s];
}

// The word for a state as sent: its own, or the service's word for a
// state the cockpit does not know.
export function stateWordOf(s: string): string {
  const t = turnState(s);
  return t ? WORDS[t] : s;
}

// Colour only for status: the cockpit's own ok and bad classes.
const TONE: Partial<Record<TurnState, string>> = {
  completed: 'ok',
  failed: 'bad',
};

export function stateTone(s: TurnState): string {
  return TONE[s] ?? '';
}
