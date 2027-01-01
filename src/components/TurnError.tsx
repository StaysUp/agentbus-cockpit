import React from 'react';
import { Turn } from '../types';
import { CopyButton } from './Icons';
import { KeyLinks, Notice } from './Notice';

// Whether a turn failed with something to read: AgentBus's sentence, or what
// its agent wrote.
export const hasError = (t: Turn): boolean => t.state === 'failed' && !t.stopped && !!(t.error || t.errorTail);

// The command that ends an error of AgentBus up to 0.7.7, to log a tool in.
// It has no backticks there, and the record keeps it.
const LOGIN_LINE = /^([\s\S]*? run this on [^\n]*? as you: )([\s\S]+)$/;

// An error's text, with each command in it as code and its Copy.
const ErrorText: React.FC<{ text: string }> = ({ text }) => {
  const [, before, line] = LOGIN_LINE.exec(text) ?? [];
  const parts = line ? [before, line] : text.split(/`([^`]+)`/);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 ? (
          <React.Fragment key={i}>
            <code>{part}</code> <CopyButton text={part} label="Copy command" onScreen />
          </React.Fragment>
        ) : (
          <KeyLinks key={i} text={part} />
        ),
      )}
    </>
  );
};

// Why a turn failed, whole, in the turn panel: AgentBus's sentence, then the
// last lines its agent wrote, unless they say just the same.
export const TurnError: React.FC<{ turn: Turn }> = ({ turn }) => {
  if (!hasError(turn)) return null;
  const { error, errorTail } = turn;
  return (
    <div className="turn-err">
      {error && (
        <Notice kind="error">
          <ErrorText text={error} />
        </Notice>
      )}
      {errorTail && errorTail !== error && (
        <>
          <div className="sub-h">The agent's last lines</div>
          <pre className="term">{errorTail}</pre>
        </>
      )}
    </div>
  );
};
