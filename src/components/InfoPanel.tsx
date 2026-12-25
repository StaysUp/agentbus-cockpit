import React, { useEffect, useRef, useState } from 'react';
import { CloseIcon } from './Icons';
import { ColHead } from './PageFrame';

// The one side panel behind every info icon: the long text a package, a need,
// an app or a key has, on the same page. The text is the service's own, the
// one agents read, and it is shown as text, never as HTML. Focus moves in
// when it opens and goes back when it closes; Esc closes it.
//
// Give it a key when another row's text may take its place.
export const InfoPanel: React.FC<{ title: string; text?: string; onClose: () => void; children?: React.ReactNode }> = ({
  title,
  text,
  onClose,
  children,
}) => {
  const close = useRef<HTMLButtonElement>(null);
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    close.current?.focus();
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, [before]);
  return (
    <div
      className="info-panel"
      role="complementary"
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <ColHead
        title={title}
        action={
          <button ref={close} type="button" className="icon-btn info-close" title="Close" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        }
      />
      <div className="colbody pg-body">
        {children}
        {text && <LongText text={text} />}
      </div>
    </div>
  );
};

// LongText is the service's own text, shown as text. It is written with lines
// broken for a file, so a broken line runs on; an empty line, a list item and
// an indented line keep their own.
export const LongText: React.FC<{ text: string }> = ({ text }) => (
  <p className="info-text">{text.trim().replace(/([^\n])\n(?![\n\s]|[-*] |\d+\. )/g, '$1 ')}</p>
);

// A titled part of a panel, such as a need's how-to under a package's text.
export const InfoPart: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <>
    <h2 className="pg-ctl-h">{title}</h2>
    {children}
  </>
);
