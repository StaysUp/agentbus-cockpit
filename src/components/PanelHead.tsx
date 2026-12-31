import React from 'react';
import { Level } from '../types';
import { BackButton } from './BackButton';
import { CloseIcon } from './Icons';
import { Session } from '../words';

// The right panel's header: the levels above the shown one as quiet links,
// then the shown level's own title. "Session › Turn 1 › Call 2 of 7". The ×
// at the far right closes the panel.
export const PanelHead: React.FC<{
  up: { level: Level; label: string }[];
  onLevel?: (level: Level) => void;
  onClose?: () => void;
  children: React.ReactNode;
}> = ({ up, onLevel, onClose, children }) => {
  const parent = up.length > 1 && onLevel ? up[up.length - 1] : undefined;
  return (
    <header id="p-head" className="colhead">
      {/* On a narrow screen the panel is a column of its own, and back is its close (or steps up from a call to its turn). */}
      {onClose && <BackButton label={parent ? parent.label : Session} onClick={parent ? () => onLevel!(parent.level) : onClose} />}
      <div className="colhead-title">
        {up.map((u) => (
          <React.Fragment key={u.level}>
            <button className="crumb" data-level={u.level} onClick={() => onLevel?.(u.level)}>
              {u.label}
            </button>
            <span className="crumb-sep">›</span>
          </React.Fragment>
        ))}
        {children}
      </div>
      {onClose && (
        <button className="icon-btn p-close" onClick={onClose} aria-label="Close the panel" title="Close (Esc)">
          <CloseIcon />
        </button>
      )}
    </header>
  );
};
