import React from 'react';
import { CopyButton } from './Icons';
import { KeyLinks } from './Notice';

// Said is a sentence of AgentBus's own, as it is. What stands in backticks is a command
// to run: it shows as code, with a button that copies it.
export const Said: React.FC<{ text: string }> = ({ text }) => (
  <span className="said">
    {text.split(/(`[^`]+`)/).map((part, i) =>
      i % 2 ? (
        <React.Fragment key={i}>
          <code>{part.slice(1, -1)}</code>
          <CopyButton text={part.slice(1, -1)} label="Copy the command" onScreen />
        </React.Fragment>
      ) : (
        <KeyLinks key={i} text={part} />
      ),
    )}
  </span>
);
