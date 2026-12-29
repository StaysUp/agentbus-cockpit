import React, { createContext, useContext } from 'react';
import { follow, PAGE_PATHS } from '../page';

// Opens a run of an automation on the Automations page. Absent where that page
// is not to be had: what names a run is then text.
export const OpenRun = createContext<((id: string) => void) | undefined>(undefined);

export const RunLink: React.FC<{ run?: string; children: React.ReactNode }> = ({ run, children }) => {
  const open = useContext(OpenRun);
  if (!open || !run) return children;
  return (
    <a
      className="link-btn origin-link"
      href={`${PAGE_PATHS.automations}#${run}`}
      onClick={(e) => {
        e.stopPropagation();
        follow(() => open(run))(e);
      }}
    >
      {children}
    </a>
  );
};
