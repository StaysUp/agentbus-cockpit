import React from 'react';
import { CopyButton } from './Icons';
import { KeyLinks } from './Notice';

// Said is a sentence of AgentBus's own, as it is. What stands in backticks is a command
// to run: it shows as code, with a button that copies it. A full stop or a comma right
// after it stays with it, before the button.
export const Said: React.FC<{ text: string }> = ({ text }) => (
  <span className="said">
    {text.split(/(`[^`]+`[.,]?)/).map((part, i) => {
      if (i % 2 === 0) return <KeyLinks key={i} text={part} />;
      const [, command, mark] = part.split('`');
      return (
        <React.Fragment key={i}>
          <code>{command}</code>
          {mark}
          <CopyButton text={command} label="Copy the command" onScreen />
        </React.Fragment>
      );
    })}
  </span>
);
