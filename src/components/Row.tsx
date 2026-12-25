import React, { createContext, useContext } from 'react';
import { InfoIcon, PencilIcon, PlusIcon, TrashIcon } from './Icons';

// The one list and the one row, for every kind: what it is, its name, one
// status mark after the name (Icons.tsx Status, only when there is something
// to say), one short line, the data, and the actions at the right.
//
// With columns it is a table: each value under its heading. Without, as in a
// narrow column, the values go under the name. A table of many columns with
// little room for it stacks too, each value after its heading (app.css).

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
      style={columns && { gridTemplateColumns: `minmax(12rem, 1fr) repeat(${columns.length}, auto) auto` }}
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
  name: React.ReactNode;
  status?: React.ReactNode;
  line?: React.ReactNode;
  // One value per column, in the columns' order.
  data?: React.ReactNode[];
  actions?: React.ReactNode;
  // How deep it is under another row, for a tree.
  depth?: number;
  // Given, the whole row picks it, and its name is the button that does.
  onSelect?: () => void;
  on?: boolean;
  className?: string;
  // What opens under the row, such as a field.
  children?: React.ReactNode;
  // data-* attributes that say which one it is.
  [data: `data-${string}`]: string | undefined;
}

export const Row: React.FC<RowProps> = ({ icon, name, status, line, data = [], actions, depth = 0, onSelect, on, className, children, ...ids }) => {
  const columns = useContext(Columns);
  const cell = columns ? 'cell' : undefined;
  return (
    <div
      {...ids}
      className={`row${onSelect || on ? ' pick' : ''}${on ? ' on' : ''}${className ? ` ${className}` : ''}`}
      role={columns ? 'row' : 'listitem'}
      aria-current={on || undefined}
      onClick={onSelect}
    >
      <div className="row-main" role={cell} style={depth ? { paddingLeft: `${depth * 1.25}rem` } : undefined}>
        {icon && <span className="row-ic">{icon}</span>}
        <div className="row-tx">
          <div className="row-n">
            {onSelect ? (
              // Its click reaches the row's.
              <button type="button" className="row-name">
                {name}
              </button>
            ) : (
              <span className="row-name">{name}</span>
            )}
            {status && <span className="s-icons">{status}</span>}
          </div>
          {line && <div className="row-line">{line}</div>}
        </div>
      </div>
      {data.map((d, i) => (
        <div key={i} className={`row-d${isEmpty(d) ? ' none' : ''}`} role={cell} data-col={columns?.[i]}>
          {isEmpty(d) ? columns && <span className="dim">—</span> : d}
        </div>
      ))}
      {(columns || actions) && (
        <div className="row-acts" role={cell} onClick={(e) => e.stopPropagation()}>
          {actions}
        </div>
      )}
      {children && (
        <div className="row-more" role={cell} onClick={(e) => e.stopPropagation()}>
          {children}
        </div>
      )}
    </div>
  );
};

// What a row can do, on every kind: the same words, the same icon, in this
// order. info opens the long text in the side panel.
const ACTIONS = {
  info: { word: 'About', Icon: InfoIcon },
  add: { word: 'Add', Icon: PlusIcon },
  edit: { word: 'Edit', Icon: PencilIcon },
  remove: { word: 'Remove', Icon: TrashIcon },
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
