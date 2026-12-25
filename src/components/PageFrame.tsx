import React from 'react';
import { ColumnFoot, type FootProps } from './ColumnFoot';
import { follow, PAGE_PATHS, panelOf, type Page } from '../page';

interface PageFrameProps extends FootProps {
  title: string;
  // current is the page this frame is, marked in the foot nav.
  current: Page;
  // subtitle is a small, muted note just above the column foot, such as when the settings
  // last changed.
  subtitle?: React.ReactNode;
  // The left column holds only the list to pick from; the foot is the shared
  // ColumnFoot, the same as the cockpit's. A page that is one list has
  // none: its list is the middle column, under the page's title.
  list?: React.ReactNode;
  // Beside the page's title, such as "+ New". It acts on the open tab.
  action?: React.ReactNode;
  // The middle column (what was picked) and the right one (its detail).
  // Without side, the middle column takes the width.
  main: React.ReactNode;
  side?: React.ReactNode;
}

// PageFrame is a page of its own beside the cockpit, in the mockup's three
// columns: a list with the page's title, then what was picked, then its detail.
// Each column scrolls on its own. The foot is ColumnFoot, identical to the
// cockpit's; its Cockpit row is the way back.
export const PageFrame: React.FC<PageFrameProps> = ({
  title,
  current,
  subtitle,
  list,
  action,
  main,
  side,
  ...foot
}) => {
  // Related kinds are tabs of one panel: its name is the title, and a tab of
  // a kind the source does not have is not shown.
  const panel = panelOf(current);
  const tabs = panel && panel.tabs.length > 1 ? panel.tabs.filter(([p]) => p === current || foot.nav[p]) : [];
  const head = (
    <>
      <header className="colhead">
        <h1 className="colhead-title">{tabs.length ? panel!.label : title}</h1>
        {action}
      </header>
      {tabs.length > 0 && (
        <nav className="pg-tabs" aria-label={panel!.label}>
          {tabs.map(([p, name]) => (
            <a key={p} className={`tab${p === current ? ' on' : ''}`} href={PAGE_PATHS[p]} aria-current={p === current ? 'page' : undefined} onClick={follow(foot.nav[p] ?? (() => undefined))}>
              {name}
            </a>
          ))}
        </nav>
      )}
    </>
  );
  return (
  <div id="page" className="page" aria-label={title}>
    <aside className="pg-list">
      {list && head}
      <div className="colbody">{list}</div>
      {subtitle && <p className="pg-foot-note">{subtitle}</p>}
      <ColumnFoot {...foot} current={current} />
    </aside>
    <main className={`pg-main${side ? '' : ' wide'}`}>
      {list ? (
        main
      ) : (
        <>
          {head}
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

