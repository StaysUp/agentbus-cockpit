// What a person can copy about a command that failed, to paste in an issue or
// a chat. It is made of facts the API gives as numbers and fixed words, so it
// never holds the command line, a path or a variable. The API's error text can
// hold them, so it is left out too. The output can hold anything: it is added
// only when asked for.
import { commandEnd, OUTPUT_MAX } from './commands';
import { ApiCommand } from './jobs';
import { formatElapsed } from './liveStatus';

// The output the API kept, without its last line break; '' when there is none.
export function keptOutput(c: ApiCommand): string {
  return (c.output ?? '').replace(/\n$/, '');
}

function outputFact(c: ApiCommand): string {
  if (c.output_bytes === undefined) return c.output ? 'size not reported' : 'none recorded';
  // "At most": the runner can keep less, such as when one long line was cut.
  if (c.output_bytes > OUTPUT_MAX) return `truncated (${c.output_bytes} bytes written, at most the last ${OUTPUT_MAX} kept)`;
  return 'not truncated';
}

export function failureReport(c: ApiCommand, withOutput = false): string {
  const end = commandEnd(c);
  const facts = ['AgentBus command failure', `State: ${c.state}`];
  // A reason that is not its exit code, such as a timeout.
  if (end !== c.state && end !== `exit ${c.exit_code}`) facts.push(`Reason: ${end}`);
  facts.push(`Exit code: ${c.exit_code ?? 'not reported'}`);
  if (c.duration_ms !== undefined) facts.push(`Duration: ${formatElapsed(c.duration_ms)}`);
  facts.push(`Output: ${outputFact(c)}`);
  const out = keptOutput(c);
  if (withOutput && out) facts.push('', 'Kept output:', out);
  return facts.join('\n');
}
