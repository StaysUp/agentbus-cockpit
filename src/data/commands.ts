// A command line in a chat: a turn of the shell agent, from a person's "!" line
// or an agent's run_command, as the command view reads it.
import { Turn } from '../types';
import { turnAtWork } from './turnState';
import { STATE } from '../words';
import { clip } from '../utils/format';
import { RUNS_NOTHING } from './program';

export interface CommandView {
  id: string;
  line: string;
  state: string;
  exit_code?: number;
  output?: string;
  output_bytes?: number;
  duration_ms?: number;
  error?: string;
  created: string;
  ended?: string;
}

export function commandEnded(c: Pick<CommandView, 'state'>): boolean {
  return c.state !== 'submitted' && !turnAtWork(c.state);
}

// A command line on one line, cut to max characters, for a label; the whole
// line goes on hover.
export function shortLine(line: string, max = 72): string {
  const lines = line.split(/\r?\n/);
  const cmdIdx = lines.findIndex((l) => !RUNS_NOTHING.test(l));
  const firstIdx = cmdIdx >= 0 ? cmdIdx : lines.findIndex((l) => l.trim() !== '');
  if (firstIdx < 0) return '';
  const first = firstIdx > 0 ? lines[firstIdx].trimStart() : lines[firstIdx];
  const hasMore = lines.slice(firstIdx + 1).some((l) => l.trim() !== '');
  if (first.length > max) return `${clip(first, max - 1).trimEnd()}…`;
  if (!hasMore) return first;
  if (first.length + 2 <= max) return `${first} …`;
  return `${clip(first, Math.max(0, max - 1)).trimEnd()}…`;
}

// A turn of the shell agent (a person's "!" line, run as a turn of the
// session) as the command view reads it: its line is the turn's prompt, and
// its output and exit code are on the turn. Its error shows only when it has
// no exit code (it did not start, or its runner was lost): a line that
// exited non-zero already says so.
export function turnCommand(t: Turn): CommandView {
  return {
    id: t.id,
    line: t.prompt,
    state: t.stopped ? 'canceled' : t.state,
    exit_code: t.exitCode,
    output: t.output,
    output_bytes: t.outputBytes,
    duration_ms: t.durationMs,
    error: t.state === 'failed' && !t.stopped && t.exitCode === undefined ? t.error : undefined,
    created: t.startedAt,
    ended: t.endedAt,
  };
}

// The line a message runs as a command: the text after a leading "!", or
// null for a message to the agent. A "!" with nothing after it has no line,
// so it is a message too.
export function bangLine(text: string): string | null {
  const t = text.trimStart();
  const line = t.startsWith('!') ? t.slice(1).trim() : '';
  return line === '' ? null : line;
}

// How a command ended, in a few words.
export function commandEnd(c: CommandView): string {
  if (c.state === 'completed') return 'exit 0';
  if (c.state === 'canceled') return STATE.canceled;
  return c.exit_code !== undefined ? `exit ${c.exit_code}` : 'failed';
}
