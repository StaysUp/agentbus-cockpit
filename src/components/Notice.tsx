import React, { createContext, useContext } from 'react';
import { KEY_ID } from '../data/apiKeys';
import { follow, PAGE_PATHS } from '../page';
import { LOADING } from '../words';

// One look for every message that is not data: an error is red, a warning
// amber. An error is something that did not happen (a refusal, a failed
// read); a warning is something to know before acting (files not applied, a
// folder too big to track). A hint is neither: it names the next step to take
// (the accent tints). inline sits inside a line of text.
export type NoticeKind = 'error' | 'warn' | 'hint';

export const Notice: React.FC<{
  kind: NoticeKind;
  inline?: boolean;
  className?: string;
  role?: string;
  title?: string;
  id?: string;
  children: React.ReactNode;
}> = ({ kind, inline, className, role, title, id, children }) => {
  const base = { error: 'form-error', warn: 'form-warn', hint: 'form-hint' }[kind];
  const cls = `${base}${className ? ` ${className}` : ''}`;
  const r = role;
  const words = React.Children.map(children, (c) => (typeof c === 'string' ? <KeyLinks text={c} /> : c));
  return inline ? (
    <span id={id} className={cls} role={r} title={title}>
      {words}
    </span>
  ) : (
    <div id={id} className={cls} role={r} title={title}>
      {words}
    </div>
  );
};

// Opens a key on the API keys page. Absent where that page is not to be had: a
// key's id is then text.
export const OpenKey = createContext<((id: string) => void) | undefined>(undefined);

// Text with each key it names as a link to that key: a refusal names the key
// whose line refused.
export const KeyLinks: React.FC<{ text: string }> = ({ text }) => {
  const open = useContext(OpenKey);
  if (!open) return text;
  return text.split(new RegExp(`(${KEY_ID.source})`)).map((part, i) =>
    i % 2 ? (
      <a
        key={i}
        className="key-link"
        href={`${PAGE_PATHS.keys}#${part}`}
        onClick={(e) => {
          e.stopPropagation();
          follow(() => open(part))(e);
        }}
      >
        {part}
      </a>
    ) : (
      part
    ),
  );
};

// Text with `code` spans, for the cockpit's own messages that name a
// command: each backticked part is shown as code, never as backticks.
export const WithCode: React.FC<{ text: string }> = ({ text }) => (
  <>
    {text.split(/(`[^`]+`)/).map((part, i) =>
      part.startsWith('`') && part.endsWith('`') && part.length > 1 ? <code key={i}>{part.slice(1, -1)}</code> : <KeyLinks key={i} text={part} />,
    )}
  </>
);

// The one loading line: one word, with its ellipsis.
export const Loading: React.FC<{ className?: string }> = ({ className }) => (
  <p className={`dim loading${className ? ` ${className}` : ''}`}>{LOADING}</p>
);
