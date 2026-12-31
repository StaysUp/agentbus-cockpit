// A delivered answer (a turn of origin result) as a reply card shows it.
// AgentBus writes the result into the turn's prompt (framework
// queue/asked.go ResultPrompt): a header line, then "Agent:", "Turn: <id>,
// <state>", "Session:", maybe "Error:" and "Changed files:", then "Its final
// reply:" and the reply in a fenced block. The card reads the parts it needs
// from there and drops the header prose; the structured facts (who, which
// ask, which thread) come from the turn's origin.
import { Turn } from '../types';
import { Notice } from './notice';
import { SHELL_HARNESS } from './tree';

export interface DeliveredResult {
  // The work turn's state as the result names it ("finished", "failed
  // (refused)").
  state?: string;
  // The work's turn, and the session it ran in.
  turn?: string;
  session?: string;
  error?: string;
  // The final reply, without its fence.
  reply?: string;
}

// True when the turn is a delivered answer with the 0.6.14 fields: it names
// the ask it replies to. Older records keep today's look.
export function isReplyCard(t: Pick<Turn, 'origin'>): boolean {
  return t.origin?.kind === 'result' && !!t.origin.replyTo;
}

export function deliveredResult(prompt: string): DeliveredResult {
  const out: DeliveredResult = {};
  const lines = prompt.split('\n');
  for (const line of lines) {
    const turn = /^Turn: (\S+), (.+)$/.exec(line);
    if (turn && out.state === undefined) {
      out.turn = turn[1];
      out.state = turn[2].trim();
    }
    const session = /^Session: (\S+)$/.exec(line);
    if (session && out.session === undefined) out.session = session[1];
    const err = /^Error: (.+)$/.exec(line);
    if (err && out.error === undefined) out.error = err[1].trim();
    if (line.startsWith('Its final reply:')) break;
  }
  const at = lines.findIndex((l) => l.startsWith('Its final reply:'));
  if (at >= 0) out.reply = quoted(lines, at + 1);
  return out;
}

// The text quoted from line i on, without its fence: the fence opens on the
// first line of backticks and closes on the next line that is the same fence.
function quoted(lines: string[], i: number): string | undefined {
  while (i < lines.length && lines[i].trim() === '') i++;
  const fence = /^(`{3,})[^`]*$/.exec(lines[i] ?? '');
  if (!fence) return lines.slice(i).join('\n').trim() || undefined;
  const end = lines.indexOf(fence[1], i + 1);
  return lines.slice(i + 1, end < 0 ? undefined : end).join('\n');
}

// How a command handed to AgentBus ended (framework queue/asked.go
// commandPrompt): "Command:", "Id:", "State: <state> (<why>)", "Exit code:",
// "Ran for:", maybe "Error:", then its output in a fenced block. Any line may
// be missing. The id's line names an API route, for the agent alone.
export interface CommandResult {
  line?: string;
  state?: string;
  why?: string;
  exit?: string;
  ran?: string;
  error?: string;
  output?: string;
  // About the output: that there was none, or how much of it is here.
  note?: string;
}

export function isCommandResult(t: Pick<Turn, 'origin'>, notice: Notice | null): boolean {
  return t.origin?.kind === 'result' && (notice?.kind === 'command result' || t.origin.agent === SHELL_HARNESS);
}

const NO_OUTPUT = 'It wrote no output.';

export function commandResult(text: string): CommandResult {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => /^(Its output:|The end of its output\b)/.test(l));
  const head = at < 0 ? lines : lines.slice(0, at);
  const field = (name: string) => head.find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2).trim() || undefined;
  const state = /^(\S+)(?: \((.*)\))?$/.exec(field('State') ?? '');
  const part = /\(the (last \d+ of \d+ bytes)\)/.exec(lines[at] ?? '');
  return {
    line: field('Command'),
    state: state?.[1],
    why: state?.[2],
    exit: field('Exit code'),
    ran: field('Ran for'),
    error: field('Error'),
    output: at < 0 ? undefined : quoted(lines, at + 1),
    note: part ? `The ${part[1]}.` : head.includes(NO_OUTPUT) ? NO_OUTPUT : undefined,
  };
}
