import React from 'react';
import { ColumnFoot, type FootProps } from './ColumnFoot';
import { follow, hrefOf, panelOf, type Page, type Place } from '../page';

// One sub-panel of a panel: its name, its address, and how to open it.
export interface SubPanel {
  id: string;
  name: string;
  href: string;
  on: boolean;
  open: () => void;
  // A mark after the name, such as "Unsaved".
  mark?: React.ReactNode;
}

interface PageFrameProps extends FootProps {
  // The open sub-panel, or the page where the panel has none.
  title: string;
  // current is the page this frame is, marked in the foot nav.
  current: Page;
  // The sub-panel on screen, when it is not the page itself.
  at?: Place;
  // subtitle is a small, muted note just above the column foot, such as when the settings
  // last changed.
  subtitle?: React.ReactNode;
  // The sub-panels, when the page keeps its own (Machines, Settings): main then
  // brings its own header. Else they are the panel's (PANELS), and main is the
  // open one's list, under its title.
  list?: SubPanel[];
  // Beside the title, such as "+ New".
  action?: React.ReactNode;
  // The middle column (what was picked) and the right one (its detail).
  // Without side, the middle column takes the width.
  main: React.ReactNode;
  side?: React.ReactNode;
}

// SubPanels are a panel's parts, in the left column, the same on every panel.
const SubPanels: React.FC<{ of: SubPanel[] }> = ({ of }) =>
  of.map((s) => (
    <a key={s.id} href={s.href} className={`prow pick${s.on ? ' on' : ''}`} data-part={s.id} aria-current={s.on} onClick={follow(s.open)}>
      <span className="pr-n">
        {s.name}
        {s.mark}
      </span>
    </a>
  ));

// PageFrame is a page of its own beside the cockpit, in the mockup's three
// columns: the panel's name and its sub-panels, then the open one, then the
// detail of what was picked in it. A panel of one kind has no sub-panels.
// Each column scrolls on its own. The foot is ColumnFoot, identical to the
// cockpit's; its Cockpit row is the way back.
export const PageFrame: React.FC<PageFrameProps> = ({
  title,
  current,
  at = current,
  subtitle,
  list,
  action,
  main,
  side,
  ...foot
}) => {
  const panel = panelOf(current)!;
  const subs =
    list ??
    (panel.subs.length > 1
      ? panel.subs
          .filter(([p]) => p === at || foot.nav[p])
          .map(([p, name]) => ({ id: p, name, href: hrefOf(p), on: p === at, open: foot.nav[p] ?? (() => undefined) }))
      : []);
  // The page's one h1: the panel's name, or the page's own where there are no
  // sub-panels.
  const Title = subs.length ? 'h2' : 'h1';
  return (
  <div id="page" className="page" aria-label={title}>
    <aside className="pg-list">
      {subs.length > 0 && (
        <header className="colhead">
          <h1 className="colhead-title">{panel.label}</h1>
        </header>
      )}
      <div className="colbody">
        <SubPanels of={subs} />
      </div>
      {subtitle && <p className="pg-foot-note">{subtitle}</p>}
      <ColumnFoot {...foot} current={current} />
    </aside>
    <main className={`pg-main${side ? '' : ' wide'}`}>
      {list ? (
        main
      ) : (
        <>
          <header className="colhead">
            <Title className="colhead-title">{title}</Title>
            {action}
          </header>
          <div className="colbody pg-body">{main}</div>
        </>
      )}
    </main>
    {side && <section className="pg-side">{side}</section>}
  </div>
  );
};

// ColHead is a column's 72px header row: a title, a quiet note after it, and
// an action on the right.
export const ColHead: React.FC<{ title: React.ReactNode; sub?: React.ReactNode; action?: React.ReactNode }> = ({
  title,
  sub,
  action,
}) => (
  <header className="colhead">
    <div className="colhead-title">
      {title}
      {sub && <span className="ch-sub">{sub}</span>}
    </div>
    {action}
  </header>
);

