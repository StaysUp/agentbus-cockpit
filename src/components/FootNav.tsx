import React, { useState } from 'react';
import { AgentsNavIcon, AppsNavIcon, CockpitNavIcon, FeedbackNavIcon, IntegrationsNavIcon, KeysNavIcon, MachinesNavIcon, ModelsNavIcon, PackagesNavIcon, SettingsNavIcon } from './Icons';
import { follow, PAGE_PATHS, type Nav, type Page } from '../page';
import { FeedbackDialog } from './FeedbackDialog';

interface FootNavProps {
  // The page on screen; its row is shown as the current one.
  current: Page;
  nav: Nav;
  // The AgentBus build, for the Feedback box.
  version?: string;
}

// The pages, in the nav's order, each with its icon and its name.
const ROWS: [Page, typeof CockpitNavIcon, string][] = [
  ['cockpit', CockpitNavIcon, 'Cockpit'],
  ['agents', AgentsNavIcon, 'Agents'],
  ['apps', AppsNavIcon, 'Apps'],
  ['machines', MachinesNavIcon, 'Machines'],
  ['keys', KeysNavIcon, 'API keys'],
  ['models', ModelsNavIcon, 'Models'],
  ['integrations', IntegrationsNavIcon, 'Integrations'],
  ['packages', PackagesNavIcon, 'Packages'],
  ['settings', SettingsNavIcon, 'Settings'],
];

// FootNav is the one foot nav list, the same rows in the same order on the
// cockpit and on every page. The page you are on stays in its place, marked as
// current rather than left out, so nothing moves. A page the source does not
// have is the only row not shown. Feedback opens a small box rather than a
// page; this owns that box, so the cockpit and the pages both open it the same
// way.
export const FootNav: React.FC<FootNavProps> = ({ current, nav, version }) => {
  const [feedback, setFeedback] = useState(false);
  // One row: the current page as plain marked text, any other as a link.
  const row = ([page, Icon, label]: (typeof ROWS)[number]) => {
    const go = nav[page];
    const icon = <Icon className="sl-ic" size={16} strokeWidth={1.8} aria-hidden="true" />;
    if (page === current) {
      return (
        <span key={page} className="side-link pick on" aria-current="page">
          {icon}
          <span>{label}</span>
        </span>
      );
    }
    if (!go) return null;
    return (
      <a key={page} className="side-link" title={label} href={PAGE_PATHS[page]} onClick={follow(go)}>
        {icon}
        <span>{label}</span>
      </a>
    );
  };
  return (
    <>
      <nav className="side-links" aria-label="Pages">
        {ROWS.map(row)}
        <button type="button" className="side-link feedback-link" onClick={() => setFeedback(true)}>
          <FeedbackNavIcon className="sl-ic" size={16} strokeWidth={1.8} aria-hidden="true" />
          <span>Feedback</span>
        </button>
      </nav>
      {feedback && <FeedbackDialog version={version} onClose={() => setFeedback(false)} />}
    </>
  );
};
