import React, { useState } from 'react';
import { CockpitNavIcon, FeedbackNavIcon, KeysNavIcon, LibraryNavIcon, MachinesNavIcon, PackagesNavIcon, SettingsNavIcon } from './Icons';
import { follow, hrefOf, PANELS, type Nav, type Page } from '../page';
import { FeedbackDialog } from './FeedbackDialog';

interface FootNavProps {
  // The page on screen; its row is shown as the current one.
  current: Page;
  nav: Nav;
  // The AgentBus build, for the Feedback box.
  version?: string;
}

// Each panel's icon, by its name (PANELS in page.ts).
const ICONS: Record<string, typeof CockpitNavIcon> = {
  Cockpit: CockpitNavIcon,
  Library: LibraryNavIcon,
  Keys: KeysNavIcon,
  Packages: PackagesNavIcon,
  Machines: MachinesNavIcon,
  Settings: SettingsNavIcon,
};

// FootNav is the one foot nav list, the same rows in the same order on the
// cockpit and on every page. The panel you are on stays in its place, marked as
// current rather than left out, so nothing moves. A panel the source has no
// page of is the only row not shown. Feedback opens a small box rather than a
// page; this owns that box, so the cockpit and the pages both open it the same
// way.
export const FootNav: React.FC<FootNavProps> = ({ current, nav, version }) => {
  const [feedback, setFeedback] = useState(false);
  // One row: the panel on screen as plain marked text, any other as a link to
  // its first sub-panel the source has.
  const row = ({ label, subs }: (typeof PANELS)[number]) => {
    const Icon = ICONS[label];
    const icon = <Icon className="sl-ic" size={16} strokeWidth={1.8} aria-hidden="true" />;
    if (subs.some(([at]) => at === current)) {
      return (
        <span key={label} className="side-link pick on" aria-current="page">
          {icon}
          <span>{label}</span>
        </span>
      );
    }
    const to = subs.find(([at]) => nav[at])?.[0];
    if (!to) return null;
    return (
      <a key={label} className="side-link pick" title={label} href={hrefOf(to)} onClick={follow(nav[to]!)}>
        {icon}
        <span>{label}</span>
      </a>
    );
  };
  return (
    <>
      <nav className="side-links" aria-label="Pages">
        {PANELS.map(row)}
        <button type="button" className="side-link pick feedback-link" onClick={() => setFeedback(true)}>
          <FeedbackNavIcon className="sl-ic" size={16} strokeWidth={1.8} aria-hidden="true" />
          <span>Feedback</span>
        </button>
      </nav>
      {feedback && <FeedbackDialog version={version} onClose={() => setFeedback(false)} />}
    </>
  );
};
