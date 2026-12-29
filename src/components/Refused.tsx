import React from 'react';
import { CallRefusal } from '../data/turns';
import { TOOL_STATE } from '../words';

export const refusedWord = (r: CallRefusal): string => (r.possible ? TOOL_STATE.maybeRefused : TOOL_STATE.refused);

// The mark of a tool call the box refused something of, the same in the Tools
// tab and the call view: the word, then the first path and how many more, or
// with all, every path.
export const Refused: React.FC<{ refusal: CallRefusal; all?: boolean }> = ({ refusal, all }) => {
  const shown = all ? refusal.paths : refusal.paths.slice(0, 1);
  const more = refusal.paths.length - shown.length;
  return (
    <div className="refused warn">
      {refusedWord(refusal)}
      {shown.map((p) => (
        <React.Fragment key={p}>
          {' · '}
          <code>{p}</code>
        </React.Fragment>
      ))}
      {more > 0 && ` · ${more} more`}
    </div>
  );
};
