import React, { useState } from 'react';
import { failureReport, keptOutput } from '../data/failureReport';
import { ApiCommand } from '../data/jobs';
import { Button, Switch } from './Controls';
import { Dialog, DialogActions } from './Dialog';
import { Notice } from './Notice';

// The report of a failed command: the exact text Copy puts on the clipboard,
// in view before it does. The output is left out until the person adds it.
export const FailureReportDialog: React.FC<{ c: ApiCommand; onClose: () => void }> = ({ c, onClose }) => {
  const [withOutput, setWithOutput] = useState(false);
  // The last copy that finished. It speaks only for the text it copied, so a
  // report changed since then is not "Copied".
  const [last, setLast] = useState<{ text: string; ok: boolean } | null>(null);
  const text = failureReport(c, withOutput);
  const done = last?.text === text ? last : null;
  const copy = async () => {
    // What an earlier copy left is about to be replaced.
    setLast(null);
    try {
      // Absent on a page that is not https or localhost: that throws too.
      await navigator.clipboard.writeText(text);
      setLast({ text, ok: true });
    } catch {
      setLast({ text, ok: false });
    }
  };
  return (
    <Dialog title="Failure report" className="report-dialog" onClose={onClose}>
      <pre className="sh-out" tabIndex={0} aria-label="Report">
        {text}
      </pre>
      {keptOutput(c) && <Switch name="with_output" label="Include the kept output" on={withOutput} onChange={setWithOutput} />}
      {withOutput && <Notice kind="warn">Read it before you share it: output can hold paths, commands and secrets.</Notice>}
      {done?.ok === false && (
        <Notice kind="error" role="alert">
          It could not be copied. Select the text above and copy it yourself.
        </Notice>
      )}
      <DialogActions>
        <span className="report-done" role="status">
          {done?.ok ? 'Copied' : ''}
        </span>
        <Button kind="primary" className="report-copy" onClick={copy} data-autofocus>
          Copy
        </Button>
      </DialogActions>
    </Dialog>
  );
};
