// A notice is everything AgentBus adds to a turn: a result, a command's
// result, a retry, a note while it works, its context. An agent takes them as
// text only, so the text's first line carries the kind and who it is from:
//
//	[AgentBus notice: result, from agent Reviewer]
//
// This is the one reader of such a text here, by the rule of the service's own
// (its notice package, Read and ReadMessage). A text alone never makes a
// message a notice: a person can type one. noticeOf asks the record first.
import { Turn } from '../types';
import { goFields, goTrim } from '../utils/goSpace';

export const KINDS = ['result', 'command result', 'retry', 'note', 'context'] as const;
export type NoticeKind = (typeof KINDS)[number];

export interface Notice {
  // AGENTBUS, or "agent <name>".
  from: string;
  kind: NoticeKind;
  body: string;
}

export const AGENTBUS = 'AgentBus';
const AGENT = 'agent ';
const OPEN = '[AgentBus notice: ';

// The From of an agent's name: one line, no NUL.
const agentFrom = (name: string): string => {
  const n = goFields(name.replaceAll('\0', ' ')).join(' ');
  return n ? AGENT + n : AGENTBUS;
};

// Cuts s at the first sep, or null without one.
function cut(s: string, sep: string): [string, string] | null {
  const at = s.indexOf(sep);
  return at < 0 ? null : [s.slice(0, at), s.slice(at + sep.length)];
}

// Reads a text back as the notice it is, or null for any other text: the first
// line must be whole, with a kind of KINDS.
export function readNotice(text: string): Notice | null {
  if (!text.startsWith(OPEN)) return readOld(text);
  const parts = cut(text.slice(OPEN.length), '\n\n');
  if (!parts || !parts[0].endsWith(']') || parts[0].includes('\n')) return null;
  const head = cut(parts[0].slice(0, -1), ', from ');
  const kind = KINDS.find((k) => k === head?.[0]);
  if (!head || !kind) return null;
  const from = head[1];
  if (from !== AGENTBUS && !(from.startsWith(AGENT) && from === agentFrom(from.slice(AGENT.length)))) return null;
  return { from, kind, body: parts[1] };
}

// The openings of the notices written before 0.7.5. Stored histories hold them
// for good, so reading them is reading the record.
const OLD_NOTE = '[AgentBus] A note';
const OLD_OWN = ' from AgentBus, not from the person: ';
const OLD_MESSAGE = ' with a message from ';
const OLD_PROMPT = '[AgentBus] This message is from AgentBus, not from the person: ';
const OLD_ASIDE = ', not from the person';

const MESSAGE_FROM = 'A message from ';
const MESSAGE_SENT = ', sent to this session while you work';

function readOld(text: string): Notice | null {
  if (text.startsWith(OLD_PROMPT)) {
    const body = text.slice(OLD_PROMPT.length);
    const kind = body.startsWith('the command ') ? 'command result' : body.startsWith('your last turn ') ? 'retry' : 'result';
    return { from: AGENTBUS, kind, body };
  }
  if (!text.startsWith(OLD_NOTE)) return null;
  const rest = text.slice(OLD_NOTE.length);
  if (rest !== '' && rest[0] !== ' ') return null;
  if (rest.startsWith(OLD_OWN)) return { from: AGENTBUS, kind: 'note', body: rest.slice(OLD_OWN.length) };
  const msg = rest.startsWith(OLD_MESSAGE) ? cut(rest.slice(OLD_MESSAGE.length), '\n\n') : null;
  if (!msg) return { from: AGENTBUS, kind: 'note', body: goTrim(rest) };
  const [head, said] = msg;
  return {
    from: head.startsWith(AGENT) ? agentFrom(head.slice(AGENT.length).split(OLD_ASIDE)[0]) : AGENTBUS,
    kind: 'note',
    // As a note of today says it, so readMessage reads both alike.
    body: `${MESSAGE_FROM}${cut(head, OLD_ASIDE)?.join('') ?? head}\n\n${said}`,
  };
}

// The message a note carries, sent to the session while its turn worked: who
// sent it, in words, and what it says. null for a notice that carries none.
export function readMessage(n: Notice): { by: string; text: string } | null {
  if (n.kind !== 'note' || !n.body.startsWith(MESSAGE_FROM)) return null;
  const parts = cut(n.body.slice(MESSAGE_FROM.length), '\n\n');
  const head = parts && cut(parts[0], MESSAGE_SENT);
  return head ? { by: head[0], text: parts[1] } : null;
}

// The notice a turn was started with. Only the record says AgentBus started
// it: a person's message that looks like a notice is the person's.
export function noticeOf(t: Pick<Turn, 'origin' | 'retry' | 'prompt'>): Notice | null {
  return t.origin?.kind === 'result' || t.retry ? readNotice(t.prompt) : null;
}

// The agent whose words a result carries, by the name in its first line, or,
// before 0.7.5, in its "Agent:" line.
export function noticeAgent(n: Notice): string | undefined {
  if (n.from !== AGENTBUS) return n.from.slice(AGENT.length);
  return n.kind === 'result' ? /^Agent: (.+?)(?: \((?:id|model) .*\))?$/m.exec(n.body)?.[1] : undefined;
}

// A notice in a few words, for a label.
export function noticeTitle(n: Notice): string {
  const name = noticeAgent(n);
  return `${n.kind[0].toUpperCase()}${n.kind.slice(1)}${n.kind === 'result' && name ? ` from ${name}` : ''}`;
}

// What stands for a turn's prompt where one line of it shows.
export function promptLabel(t: Pick<Turn, 'origin' | 'retry' | 'prompt'>): string {
  const n = noticeOf(t);
  return n ? noticeTitle(n) : t.prompt;
}
