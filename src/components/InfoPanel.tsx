import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { composing } from '../utils/composing';
import { CloseIcon } from './Icons';
import { ColHead } from './PageFrame';

// The one right pane: the detail of the row picked, or the long how-to of a
// need. The text is the service's own, the one agents read, and it is shown as
// text, never as HTML. A second click on the row, Esc or the close button
// closes it. Focus stays on the row, so the keyboard goes on from there; it
// goes back there when the close button is what closed it.
//
// Give it a key when another row's detail may take its place.
export const InfoPanel: React.FC<{ title: string; sub?: string; status?: React.ReactNode; text?: string; onClose: () => void; children?: React.ReactNode }> = ({
  title,
  sub,
  status,
  text,
  onClose,
  children,
}) => {
  const pane = useRef<HTMLDivElement>(null);
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useLayoutEffect(() => {
    const el = pane.current;
    return () => {
      if (el?.contains(document.activeElement) && before?.isConnected) before.focus();
    };
  }, [before]);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    // On document, before the cockpit's own handler on window. A dialog over
    // the page has its own Esc, and a field only loses focus.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || composing(e) || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      const at = e.target as HTMLElement | null;
      if (at?.matches?.('input, textarea, select')) at.blur();
      else closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div ref={pane} className="info-panel" role="complementary" aria-label={title}>
      <ColHead
        title={
          <>
            {title}
            {status}
          </>
        }
        sub={sub}
        action={
          <button type="button" className="icon-btn info-close" title="Close (Esc)" aria-label="Close" onClick={onClose}>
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
  <p dir="auto" className="info-text">{text.trim().replace(/([^\n])\n(?![\n\s]|[-*] |\d+\. )/g, '$1 ')}</p>
);

// A titled part of a panel, such as a need's how-to under a package's text.
export const InfoPart: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <>
    <h2 className="pg-ctl-h">{title}</h2>
    {children}
  </>
);

// Facts is what a pane says of its row, a name and a value each. One with no
// value is left out.
export const Facts: React.FC<{ of: [string, React.ReactNode][] }> = ({ of }) => (
  <div className="kvs">
    {of
      .filter(([, v]) => (Array.isArray(v) ? v.length : v))
      .map(([name, v]) => (
        <React.Fragment key={name}>
          <span>{name}</span>
          <span>{v}</span>
        </React.Fragment>
      ))}
  </div>
);
