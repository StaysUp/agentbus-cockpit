import React, { createContext, useContext } from 'react';
import { InfoIcon, PencilIcon, RunIcon, SignOutIcon, StopIcon, TrashIcon } from './Icons';

// The one list and the one row, for every kind: what it is, its name, one
// status mark after the name (Icons.tsx Status, only when there is something
// to say), one short line, the data, and the actions at the right.
//
// With columns it is a table: each value under its heading. Without, as in a
// narrow column, the values go under the row's lines, across its whole width. In a narrow window a table of
// many columns stacks too, each value after its heading (app.css).

const isEmpty = (d: React.ReactNode) => d === undefined || d === null || d === '';

const Columns = createContext<string[] | null>(null);

export const Rows: React.FC<{ label: string; columns?: string[]; className?: string; children: React.ReactNode }> = ({
  label,
  columns,
  className,
  children,
}) => (
  <Columns.Provider value={columns ?? null}>
    <div
      className={`rows${columns ? ' cols' : ''}${columns && columns.length > 2 ? ' many' : ''}${className ? ` ${className}` : ''}`}
      role={columns ? 'table' : 'list'}
      aria-label={label}
      style={columns && ({ '--cols': `repeat(${columns.length}, auto)` } as React.CSSProperties)}
    >
      {columns && (
        <div className="row-h" role="row">
          {['Name', ...columns, 'Actions'].map((c, i) => (
            <span key={c} role="columnheader" className={i > columns.length ? 'row-h-acts' : undefined}>
              {c}
            </span>
          ))}
        </div>
      )}
      {children}
    </div>
  </Columns.Provider>
);

export interface RowProps {
  // What it is: a mark or an icon.
  icon?: React.ReactNode;
  // Its direction is its own text's, so a name in Arabic reads right to left
  // and is cut at its end.
  name: React.ReactNode;
  status?: React.ReactNode;
  line?: React.ReactNode;
  // One value per column, in the columns' order.
  data?: React.ReactNode[];
  actions?: React.ReactNode;
  // How deep it is under another row, for a tree.
  depth?: number;
  // Given, a click anywhere on the row picks it, and its name is the button
  // that does the same from the keyboard. A button, a link or a field in the
  // row does its own thing.
  onSelect?: () => void;
  on?: boolean;
  // What a click on the name does once the row is picked. The name stays the
  // same button, so the keyboard's focus stays on it as the row is picked.
  onName?: { label: string; run: () => void };
  className?: string;
  // What opens under the row, such as a field.
  children?: React.ReactNode;
  // data-* attributes that say which one it is.
  [data: `data-${string}`]: string | undefined;
}

// Whether a click is the row's own: not on a control in it, not in what opened
// under it, and not one that reached it from a dialog.
function onRow(e: React.MouseEvent): boolean {
  const at = e.target as Element;
  const hit = at.closest('button, a, input, select, textarea, label, [role="button"], .row-more');
  return e.currentTarget.contains(at) && (!hit || hit.classList.contains('row-name') || !e.currentTarget.contains(hit));
}

export const Row: React.FC<RowProps> = ({ icon, name, status, line, data = [], actions, depth = 0, onSelect, on, onName, className, children, ...ids }) => {
  const columns = useContext(Columns);
  const cell = columns ? 'cell' : undefined;
  const values = data.map((d, i) => (
    <div key={i} className={`row-d${isEmpty(d) ? ' none' : ''}`} role={cell} data-col={columns?.[i]} title={columns && typeof d === 'string' ? d : undefined}>
      {isEmpty(d) ? columns && <span className="dim">—</span> : d}
    </div>
  ));
  return (
    <div
      {...ids}
      className={`row${onSelect || on ? ' pick' : ''}${on ? ' on' : ''}${className ? ` ${className}` : ''}`}
      role={columns ? 'row' : 'listitem'}
      aria-current={on || undefined}
      style={depth ? ({ '--in': `${depth * 1.25}rem` } as React.CSSProperties) : undefined}
      onClick={onSelect && ((e) => onRow(e) && onSelect())}
    >
      <div className="row-main" role={cell}>
        {icon && <span className="row-ic">{icon}</span>}
        <div className="row-tx">
          <div className="row-n">
            {onSelect || onName ? (
              // Without onSelect it does onName's; else its click reaches the row's.
              <button
                type="button"
                dir="auto"
                className={`row-name${onSelect ? '' : ' s-tt-edit'}`}
                title={typeof name === 'string' ? name : undefined}
                aria-label={onSelect ? undefined : onName?.label}
                onClick={onSelect ? undefined : onName?.run}
              >
                {name}
              </button>
            ) : (
              <span dir="auto" className="row-name">{name}</span>
            )}
            {status && <span className="s-icons">{status}</span>}
          </div>
          {line && (
            <div className="row-line" title={typeof line === 'string' ? line : undefined}>
              {line}
            </div>
          )}
        </div>
      </div>
      {values}
      {(columns || actions) && (
        <div className="row-acts" role={cell}>
          {actions}
        </div>
      )}
      {children && (
        <div className="row-more" role={cell}>
          {children}
        </div>
      )}
    </div>
  );
};

// What a row can do, on every kind: the same words, the same icon, in this
// order. info is only for a need, and opens its long how-to; a row's own
// detail opens with a click on the row.
const ACTIONS = {
  info: { word: 'About', Icon: InfoIcon },
  run: { word: 'Run', Icon: RunIcon },
  stop: { word: 'Stop', Icon: StopIcon },
  edit: { word: 'Edit', Icon: PencilIcon },
  remove: { word: 'Remove', Icon: TrashIcon },
  // Of a key's sign-in: a browser.
  signout: { word: 'Sign out', Icon: SignOutIcon },
} as const;

export const RowAction: React.FC<{
  act: keyof typeof ACTIONS;
  // What it acts on, for its accessible name.
  name: string;
  onClick: () => void;
  disabled?: boolean;
  // Whether what it opens is open.
  open?: boolean;
}> = ({ act, name, onClick, disabled, open }) => {
  const { word, Icon } = ACTIONS[act];
  return (
    <button type="button" className={`row-act act-${act}`} title={word} aria-label={`${word} ${name}`} aria-expanded={open} disabled={disabled} onClick={onClick}>
      <Icon />
    </button>
  );
};
