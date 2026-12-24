import React, { useState } from 'react';
import { formatWhen } from '../utils/format';
import { ChevIcon, CopyButton, DownIcon } from './Icons';
import { Markdown } from './Markdown';

// The summary the agent wrote when its history was compacted: one line, the
// summary behind a click. That click does not open the turn.
export const HistorySummary: React.FC<{
  summary: string;
  time: string;
  files?: React.ComponentProps<typeof Markdown>['files'];
}> = ({ summary, time, files }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="m-summary">
      <div className="m-summary-h">
        <button
          type="button"
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          {open ? <DownIcon /> : <ChevIcon />} History compacted
        </button>
        <span className="tb-stat">
          <time dateTime={time} title={new Date(time).toLocaleString()}>
            {formatWhen(time)}
          </time>
        </span>
      </div>
      {open && (
        <div className="m-summary-b md-reply">
          <Markdown text={summary} files={files} />
          <div className="m-copy-row">
            <CopyButton text={summary} copiedLabel="Copied" />
          </div>
        </div>
      )}
    </div>
  );
};
