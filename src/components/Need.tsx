import React from 'react';
import type { Need } from '../data/packages';
import { follow, hrefOf } from '../page';
import { OutsideIcon, Status } from './Icons';
import { RowAction } from './Row';

// An outside address, only when it is https: anything else is no link.
export function outside(url: string | undefined): URL | null {
  try {
    const u = new URL(url ?? '');
    return u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

// What a row still needs, in its status slot: one mark, then each need as its
// title, its short line (a link when the step happens outside AgentBus) and an
// info icon for the long how-to. A need that is met says nothing. One the
// service does not say about is named, never called missing. onToken: a token is
// set in Keys, so its need links there.
export const Needs: React.FC<{ of: Need[]; open?: string; onInfo: (n: Need) => void; onToken?: () => void }> = ({ of, open, onInfo, onToken }) => {
  const left = of.filter((n) => n.met !== true);
  if (left.length === 0) return null;
  return (
    <>
      {left.some((n) => n.met === false) && <Status state="needs" reason={`${left.filter((n) => n.met === false).map((n) => n.title).join(', ')} needed`} />}
      {left.map((n) => {
        const here = n.title === 'Token' && onToken;
        const to = here ? null : outside(n.url);
        const what = n.met === false ? `${n.title} needed` : n.title;
        const goes = to && `${n.short || n.title} (${to.host}, opens in a new tab)`;
        return (
          <span key={n.title} className="need">
            {what}{here || n.short || goes ? ': ' : ''}
            {here ? (
              <a href={hrefOf('tokens')} onClick={follow(here)}>
                Set it in Keys
              </a>
            ) : goes ? (
              <a href={to.href} target="_blank" rel="noopener noreferrer" title={goes} aria-label={goes}>
                {n.short || to.host} <OutsideIcon />
              </a>
            ) : (
              n.short
            )}
            <RowAction act="info" name={what} open={open === n.title} onClick={() => onInfo(n)} />
          </span>
        );
      })}
    </>
  );
};
