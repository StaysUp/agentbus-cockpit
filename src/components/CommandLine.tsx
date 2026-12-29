import React, { useEffect, useState } from 'react';
import { commandEnd, commandEnded, CommandView, shortLine } from '../data/commands';
import { formatElapsed } from '../data/liveStatus';
import { programOf } from '../data/program';
import { Button } from './Controls';
import { Notice } from './Notice';
import { STATE } from '../words';

// The most the API keeps of a command's output: its last 16 KiB. Output up to
// that is whole. Its own length does not say so: output_bytes counts bytes, and
// the runner drops the ones that are not UTF-8.
const OUTPUT_MAX = 16 * 1024;
// The words under a command that wrote more than that.
export const OUTPUT_KEPT = (bytes: number) => `The last 16 KiB of ${bytes.toLocaleString()} bytes.`;
// A Stop that came after the command ended.
export const COMMAND_ENDED = 'It had already ended.';
// The running time counts from when it was asked: the API gives no start time.
const SINCE_ASKED = 'Since it was asked. The API gives no start time, so a wait in the queue counts too.';

// A command, a turn of the shell agent, in its session's chat: the line, shortened (whole on hover), then while it runs
// how long, and Stop; once it ended, how it ended, and the end of its output,
// folded.
export const CommandLine: React.FC<{ c: CommandView; onStop?: (id: string) => Promise<'stopping' | 'not-running'> }> = ({ c, onStop }) => {
  const ended = commandEnded(c);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (c.state !== 'working') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [c.state]);
  useEffect(() => {
    if (ended) setStopping(false);
  }, [ended]);
  const stop = async () => {
    if (!onStop) return;
    setStopping(true);
    setErr(null);
    try {
      if ((await onStop(c.id)) === 'not-running') setErr(COMMAND_ENDED);
    } catch (e) {
      setStopping(false);
      setErr((e as Error).message);
    }
  };
  const out = (c.output ?? '').replace(/\n$/, '');
  const lines = out === '' ? 0 : out.split('\n').length;
  const ok = c.state === 'completed';
  const asked = Date.parse(c.created);
  return (
    <div className={`shell cmd${c.state === 'failed' ? ' failed' : ''}`} data-command={c.id} data-state={c.state}>
      <div className="sh-h">
        {/* The program, where an agent row has its agent; the whole line is on hover. */}
        <span className="cmd-agent" title={c.line}>
          <span className="asked-agent">{programOf(c.line).name}</span>
          {c.state === 'working' && <> · <span className="cmd-verb">{programOf(c.line).verb}</span></>}
          {c.state === 'submitted' && <> · <span className="cmd-verb">{STATE.submitted}</span></>}
        </span>
        <code className="sh-line" title={c.line}>
          {c.state === 'working' && <i className="spin run-spin" aria-hidden />}$ {shortLine(c.line)}
        </code>
        {c.state === 'working' && (
          <span className="sh-exit run cmd-time" title={SINCE_ASKED}>
            {isNaN(asked) ? '' : formatElapsed(now - asked)}
          </span>
        )}
        {ended && (
          <span className={`sh-exit ${ok ? 'ok' : 'bad'}`}>
            {ok ? '✓' : c.state === 'canceled' ? '■' : '✕'} {commandEnd(c)}
          </span>
        )}
        {ended && c.duration_ms !== undefined && (
          <span className="sh-meta dim" title={c.ended ? new Date(c.ended).toLocaleString() : undefined}>
            ran {formatElapsed(c.duration_ms)}
          </span>
        )}
        {!ended && onStop && (
          <Button kind="link" className="cmd-stop sh-meta" disabled={stopping} onClick={stop}>
            {stopping ? 'Stopping…' : 'Stop'}
          </Button>
        )}
      </div>
      {ended && lines > 0 && (
        <button type="button" className="sh-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide output' : `Show the end of its output (${lines} ${lines === 1 ? 'line' : 'lines'})`}
        </button>
      )}
      {open && <pre className="sh-out">{out}</pre>}
      {open && c.output_bytes !== undefined && c.output_bytes > OUTPUT_MAX && <div className="sh-note dim">{OUTPUT_KEPT(c.output_bytes)}</div>}
      {c.error && (
        <div className="tb-foot">
          <Notice kind="error" inline>
            {c.error}
          </Notice>
        </div>
      )}
      {err && (
        <Notice kind="error" inline>
          {err}
        </Notice>
      )}
    </div>
  );
};
