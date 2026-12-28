import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { composing } from '../utils/composing';
import { createPortal } from 'react-dom';
import { DownIcon, FoldCloseIcon, FoldOpenIcon, PlusIcon } from './Icons';

// The cockpit's own controls. Every select, checkbox, switch and segmented
// choice in the cockpit is one of these, so they look and behave the same
// everywhere and the browser draws none of its own. The look is the turn
// view's picker (mockup v4): a box with the value and a chevron, and a menu
// of options with a tick on the chosen one.

export interface Option {
  value: string;
  label: React.ReactNode;
  // A quiet second part on the option's line, such as a model's provider.
  hint?: React.ReactNode;
  // A second line under the label. The row grows tall enough to wrap.
  detail?: React.ReactNode;
  disabled?: boolean;
  // A group heading shown above the first option of each group.
  group?: string;
  // The row's hover text.
  title?: string;
}

// Bring the active choices row into the menu. A row already fully inside
// the menu is left where it is. scrollIntoView is the common path; setting
// scrollTop covers an environment that has no such method. Called only after
// Menu has applied its final placement and height, so the row is scrolled
// against the height the person sees (not the stylesheet's 40rem cap).
function revealActiveRow(menu: HTMLElement, row: HTMLElement): void {
  const menuBox = menu.getBoundingClientRect();
  const rowBox = row.getBoundingClientRect();
  if (rowBox.height > 0 && rowBox.top >= menuBox.top && rowBox.bottom <= menuBox.bottom) return;
  const byScroll = () => {
    const top = row.offsetTop;
    const height = row.offsetHeight || rowBox.height;
    if (rowBox.top < menuBox.top) menu.scrollTop = top;
    else menu.scrollTop = Math.max(0, top + height - menu.clientHeight);
  };
  if (typeof row.scrollIntoView !== 'function') {
    byScroll();
    return;
  }
  try {
    row.scrollIntoView({ block: 'nearest' });
  } catch {
    byScroll();
  }
}

const optionId = (menuId: string, index: number) => `${menuId}-${index}`;

// The menu, drawn over everything at the trigger's place, so a dialog that
// scrolls never cuts it off. It opens upward when there is no room below.
const Menu: React.FC<{
  id?: string;
  anchor: HTMLElement;
  label: string;
  options: Option[];
  value: string;
  active: number;
  setActive: (i: number) => void;
  onPick: (v: string) => void;
  menuRef: React.RefObject<HTMLDivElement | null>;
  align?: 'left' | 'right';
  // Said in place of the options while there are none.
  empty?: React.ReactNode;
  // A press on the menu leaves the focus in the field.
  keepFocus?: boolean;
}> = ({ id, anchor, label, options, value, active, setActive, onPick, menuRef, align, empty, keepFocus }) => {
  const [pos, setPos] = useState<React.CSSProperties>({ visibility: 'hidden' });
  // A detail line wraps inside the field's width, and stays on the screen.
  const wrap = options.some((o) => !!o.detail);
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const h = menuRef.current?.offsetHeight ?? 0;
      const below = window.innerHeight - r.bottom;
      const up = h > below - 8 && r.top > below;
      const room = Math.max(160, window.innerWidth - 16);
      const width = Math.min(Math.max(r.width, 160), room);
      const left = align === 'right' ? Math.max(8, r.right - width) : Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
      setPos({
        position: 'fixed',
        left,
        minWidth: width,
        ...(wrap ? { width, maxWidth: room } : {}),
        // Both set: the stylesheet's .menu has a top of its own.
        ...(up ? { top: 'auto', bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4, bottom: 'auto' }),
        maxHeight: Math.max(120, (up ? r.top : below) - 16),
      });
    };
    // Menu-internal scrolling must not re-place: a new pos object would
    // re-run the reveal effect and yank the active row back into view.
    const onScroll = (e: Event) => {
      const t = e.target;
      if (t instanceof Node && menuRef.current?.contains(t)) return;
      place();
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [anchor, align, menuRef, wrap]);
  // One reveal path: after placement (pos) has left the hidden first frame,
  // and whenever the active row changes, scroll against the height in place.
  useLayoutEffect(() => {
    if (active < 0 || pos.visibility === 'hidden') return;
    const menu = menuRef.current;
    const row = menu?.querySelectorAll<HTMLElement>('[role="option"]')[active];
    if (!menu || !row) return;
    revealActiveRow(menu, row);
  }, [active, pos, options, menuRef]);
  let group: string | undefined;
  return createPortal(
    <div id={id} className="menu ctl-menu" role="listbox" aria-label={label} ref={menuRef} style={pos} onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined}>
      {options.length === 0 && empty}
      {options.map((o, i) => {
        const head = o.group && o.group !== group ? o.group : undefined;
        group = o.group;
        return (
          <React.Fragment key={o.value}>
            {head && <div className="menu-g">{head}</div>}
            <button
              id={id && optionId(id, i)}
              type="button"
              role="option"
              className={`menu-i${o.detail ? ' big' : ''}${i === active ? ' act' : ''}`}
              aria-selected={o.value === value}
              data-value={o.value}
              title={o.title}
              disabled={o.disabled}
              onMouseEnter={() => setActive(i)}
              onClick={() => onPick(o.value)}
            >
              <span className="ck">{o.value === value ? '✓' : ''}</span>
              <span className="mi-l">
                {o.label}
                {o.detail && <span className="sub">{o.detail}</span>}
              </span>
              {o.hint && <span className="tag">{o.hint}</span>}
            </button>
          </React.Fragment>
        );
      })}
    </div>,
    document.body,
  );
};

// Select picks one of a few options. The trigger is a button with the
// field's name and value, so a form's [name] finds it. Variants: "field" is
// a bordered box as in a form; "quiet" is text and a chevron, for a bar
// such as the reply box; "icon" is the chevron alone, for a split button.
export const Select: React.FC<{
  name?: string;
  label: string;
  value: string;
  options: Option[];
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
  variant?: 'field' | 'quiet' | 'icon';
  className?: string;
  title?: string;
  // The field's help (FieldLabel), for a screen reader.
  help?: string;
  align?: 'left' | 'right';
}> = ({ name, label, value, options, onChange, placeholder, disabled, variant = 'field', className, title, help, align }) => {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const btn = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const chosen = options.find((o) => o.value === value);
  const usable = (i: number) => i >= 0 && i < options.length && !options[i].disabled;

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btn.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const show = () => {
    const i = options.findIndex((o) => o.value === value);
    setActive(usable(i) ? i : options.findIndex((o) => !o.disabled));
    setOpen(true);
    // Keys go to the trigger: some browsers do not focus a button on a click.
    btn.current?.focus();
  };
  const pick = (v: string) => {
    setOpen(false);
    btn.current?.focus();
    if (v !== value) onChange(v);
  };
  const step = (d: number) => {
    let i = active;
    for (let n = 0; n < options.length; n++) {
      i = (i + d + options.length) % options.length;
      if (usable(i)) return setActive(i);
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) show();
      else step(e.key === 'ArrowDown' ? 1 : -1);
    } else if ((e.key === 'Enter' || e.key === ' ') && open) {
      e.preventDefault();
      if (usable(active)) pick(options[active].value);
    } else if (e.key === 'Tab' && open) {
      setOpen(false);
    } else if (open && e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // A letter goes to the next option whose label starts with it.
      const k = e.key.toLowerCase();
      for (let n = 1; n <= options.length; n++) {
        const i = (active + n + options.length) % options.length;
        if (usable(i) && (typeof options[i].label === 'string' ? (options[i].label as string) : options[i].value).trim().toLowerCase().startsWith(k)) {
          e.preventDefault();
          setActive(i);
          break;
        }
      }
    }
  };

  return (
    <>
      <button
        type="button"
        ref={btn}
        role="combobox"
        name={name}
        value={value}
        aria-label={label}
        aria-description={help}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? menuId : undefined}
        aria-activedescendant={open && options[active] ? optionId(menuId, active) : undefined}
        title={title}
        disabled={disabled}
        className={`ctl-select ${variant}${open ? ' open' : ''}${chosen ? '' : ' empty'}${className ? ` ${className}` : ''}`}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
      >
        {variant !== 'icon' && <span className="cs-v">{chosen ? chosen.label : (placeholder ?? '')}</span>}
        <DownIcon />
      </button>
      {open && btn.current && (
        <Menu
          id={menuId}
          anchor={btn.current}
          label={label}
          options={options}
          value={value}
          active={active}
          setActive={setActive}
          onPick={pick}
          menuRef={menuRef}
          align={align}
        />
      )}
    </>
  );
};

// One rich suggestion. Searched by its value, label and search text.
// detail is the second line on screen; it is not searched, so words that
// only decorate that line (a price's "in" and "out") do not match every row.
// A group with no match is absent, because only its options carry the heading.
export interface ComboChoice {
  value: string;
  label: string;
  detail?: string;
  group?: string;
  search?: string;
  hint?: string;
  title?: string;
}

// How well a picker's choice answers what is typed: a name or path that is it,
// then one that is it in other capitals, then a name that holds it, then the
// search text. -1: not at all.
function matchRank(c: ComboChoice, text: string): number {
  const is = (s: string) => [c.label, ...(c.search ?? '').split('\n')].some((x) => x === s);
  if (is(text)) return 0;
  const q = text.toLowerCase();
  const label = c.label.toLowerCase();
  const search = (c.search ?? '').toLowerCase();
  if (label === q || search.split('\n').includes(q)) return 1;
  if (label.includes(q)) return 2;
  return search.includes(q) ? 3 : -1;
}

// Combo is a text field with suggestions in the same menu: any text may be
// typed, and a suggestion fills the field. choices, when passed, is that
// list instead of suggestions and labels.
//
// With onPick it is a picker of known things, such as folders: a pick hands
// over the choice's value, which is never shown or searched, and the caller
// says what the field then reads. It opens on a click, on typing and on an
// arrow key, not on focus alone. Enter takes the row it is on; with none, it is
// the form's.
export const Combo: React.FC<{
  name: string;
  label: string;
  value: string;
  suggestions: string[];
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  // A suggestion's name for a screen, by its value, such as a model's label:
  // shown with the value beside it, and searched too.
  labels?: Record<string, string>;
  choices?: ComboChoice[];
  // multi: the value is a list separated by commas or spaces. The suggestions
  // filter by the last (unfinished) item and a pick fills only that item.
  multi?: boolean;
  // onKeyDown gets each key the combo leaves to the field, such as Enter when
  // no suggestion is active.
  onKeyDown?: (e: React.KeyboardEvent) => void;
  // With onPick it is a picker of known things, such as folders: a pick hands
  // over the choice's value, which is never shown or searched, and the caller
  // says what the field then reads. It opens on a click, on typing and on an
  // arrow key, not on focus alone. Enter takes the row it is on; with none, it is
  // the form's.
  onPick?: (v: string) => void;
  // For a picker: the value picked now, how many choices show at most, and
  // whether Enter takes the best match of what is typed.
  chosen?: string;
  max?: number;
  firstMatch?: boolean;
  // Said in the menu while it has no choice, such as while they are read.
  empty?: React.ReactNode;
  invalid?: boolean;
  // The id of the text that says why it is invalid.
  describedBy?: string;
  // The field's help (FieldLabel), for a screen reader.
  help?: string;
  inputRef?: (el: HTMLInputElement | null) => void;
}> = ({
  name,
  label,
  value,
  suggestions,
  onChange,
  placeholder,
  disabled,
  className,
  labels,
  choices,
  multi,
  onKeyDown,
  onPick,
  chosen,
  max,
  firstMatch,
  empty,
  invalid,
  describedBy,
  help,
  inputRef,
}) => {
  const [open, setOpen] = useState(false);
  // The row moved to, by its value: the list can change while it is open.
  const [activeValue, setActiveValue] = useState<string | null>(null);
  // The list filters by what the person typed since it opened, never by a
  // value picked from it; a pick closes it, and focus returning does not
  // open it again.
  const [typed, setTyped] = useState(false);
  const picked = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const match = multi ? value.match(/^(.*[\s,]+)?([^\s,]*)$/) : null;
  const prefix = match?.[1] ?? '';
  const q = typed ? (multi ? (match?.[2] ?? value) : value).trim().toLowerCase() : '';
  const taken = multi ? new Set(value.split(/[\s,]+/).filter(Boolean)) : null;
  const options: Option[] = onPick
    ? (choices ?? [])
        .map((c) => ({ c, rank: q ? matchRank(c, value.trim()) : 0 }))
        .filter((x) => x.rank >= 0)
        .sort((a, b) => a.rank - b.rank)
        .slice(0, max)
        .map(({ c }) => ({ value: c.value, label: c.label, hint: c.hint, title: c.title }))
    : choices
    ? choices
        .filter((c) => {
          if (taken?.has(c.value)) return false;
          if (!q) return true;
          if (c.value.toLowerCase() === q) return false;
          return [c.label, c.value, c.search ?? ''].join('\n').toLowerCase().includes(q);
        })
        .map((c) => ({ value: c.value, label: c.label, detail: c.detail || undefined, group: c.group }))
    : suggestions
        .filter((s) => {
          if (taken?.has(s)) return false;
          if (!q) return true;
          return (s.toLowerCase().includes(q) || !!labels?.[s]?.toLowerCase().includes(q)) && s.toLowerCase() !== q;
        })
        .map((s) => (labels?.[s] ? { value: s, label: labels[s], hint: s } : { value: s, label: s }));
  const shown = open && (options.length > 0 || !!empty) && !disabled;
  // The row Enter takes: the one moved to, else a picker's best match. A row
  // moved to that left the list is no row.
  const best = activeValue === null && firstMatch && q && options.length > 0;
  const at = best ? 0 : options.findIndex((o) => o.value === activeValue);
  // A picker starts afresh each time: what was typed before it closed no
  // longer filters.
  const close = () => {
    setOpen(false);
    if (onPick) setTyped(false);
  };
  // A pick fills the whole value, or only the item being typed in a multi
  // picker, and hands a picker's value to its onPick.
  const fill = (v: string) => onChange(multi ? `${prefix}${v}` : v);
  const take = (v: string) => {
    if (onPick) onPick(v);
    else fill(v);
    close();
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (input.current?.contains(t) || menuRef.current?.contains(t)) return;
      close();
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  return (
    <>
      <input
        ref={(el) => {
          input.current = el;
          inputRef?.(el);
        }}
        name={name}
        type="text"
        aria-label={label}
        role="combobox"
        aria-expanded={shown}
        aria-controls={shown ? menuId : undefined}
        aria-activedescendant={shown && options[at] ? optionId(menuId, at) : undefined}
        aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-description={help}
        className={className}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        spellCheck={false}
        autoComplete="off"
        onFocus={() => {
          if (onPick) return;
          if (picked.current) {
            picked.current = false;
            return;
          }
          setTyped(false);
          setActiveValue(null);
          setOpen(true);
        }}
        // A click on the field opens the list again after Escape or a pick
        // closed it; focus alone does not come again then.
        onClick={() => {
          // A picker that shows nothing, for a text no choice matches, shows its
          // choices again.
          if ((onPick ? shown : open) || disabled) return;
          setTyped(false);
          setActiveValue(null);
          setOpen(true);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setTyped(true);
          setOpen(true);
          setActiveValue(null);
        }}
        onKeyDown={(e) => {
          if (composing(e.nativeEvent)) return;
          if (e.key === 'Escape' && shown) {
            e.preventDefault();
            e.stopPropagation();
            close();
            return;
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
            // A closed picker opens on its first row.
            if (onPick && !shown) {
              setTyped(false);
              return setActiveValue(choices?.[0]?.value ?? null);
            }
            const n = options.length;
            const down = e.key === 'ArrowDown';
            // From no option: down is the first, up the last. The ends wrap.
            if (!n) return;
            const next = at < 0 ? (down ? 0 : n - 1) : (at + (down ? 1 : -1) + n) % n;
            setActiveValue(options[next].value);
            return;
          }
          if (e.key === 'Tab') {
            close();
            return;
          }
          if (
            // Enter that confirms an IME candidate (Safari reports it as keyCode 229) is the input method's.
            e.key === 'Enter' &&
            !e.nativeEvent.isComposing &&
            e.nativeEvent.keyCode !== 229 &&
            shown &&
            at >= 0
          ) {
            e.preventDefault();
            take(options[at].value);
            return;
          }
          onKeyDown?.(e);
        }}
      />
      {shown && input.current && (
        <Menu
          // Placed again once the choices are there: they need more room.
          key={options.length > 0 ? 'options' : 'empty'}
          id={menuId}
          anchor={input.current}
          label={label}
          options={options}
          value={onPick ? (chosen ?? '') : value}
          active={at}
          empty={empty}
          keepFocus={!!onPick}
          setActive={(n) => setActiveValue(options[n]?.value ?? null)}
          onPick={(v) => {
            take(v);
            picked.current = true;
            input.current?.focus();
          }}
          menuRef={menuRef}
        />
      )}
    </>
  );
};

// Switch is on or off, in the mockup's look. It is the cockpit's one
// control for a yes or a no: never a select, a checkbox or a two-way Seg.
export const Switch: React.FC<{
  name?: string;
  label: React.ReactNode;
  on: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  className?: string;
  // What on means, in a few words, as its tooltip.
  title?: string;
}> = ({ name, label, on, onChange, disabled, className, title }) => (
  <button
    type="button"
    role="switch"
    name={name}
    title={title}
    aria-checked={on}
    disabled={disabled}
    className={`ctl-switch${className ? ` ${className}` : ''}`}
    onClick={() => onChange(!on)}
  >
    <span className={`sw${on ? ' on' : ''}`} aria-hidden="true" />
    <span>{label}</span>
  </button>
);

// Seg is one choice of a few, side by side.
export interface SegOption {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
  title?: string;
}

export const Seg: React.FC<{
  label: string;
  value: string;
  options: SegOption[];
  onChange: (v: string) => void;
  // The attribute each option carries its value in, for tests and styles.
  dataKey?: string;
  // The field's help (FieldLabel), for a screen reader.
  help?: string;
}> = ({ label, value, options, onChange, dataKey, help }) => (
  <span className="nd-seg" role="radiogroup" aria-label={label} aria-description={help}>
    {options.map((o) => (
      <button
        type="button"
        role="radio"
        key={o.value}
        {...(dataKey ? { [`data-${dataKey}`]: o.value } : {})}
        aria-checked={value === o.value}
        className={value === o.value ? 'on' : ''}
        disabled={o.disabled}
        title={o.title}
        onClick={() => onChange(o.value)}
      >
        {o.label}
      </button>
    ))}
  </span>
);

// Button is every button with words in the cockpit, in one of four looks:
// "primary" is the one main action of a form or a step (ink), "secondary"
// any other action beside it (white, outlined), "quiet" an action in a
// column header (no fill until hovered), "link" a text action inside a line
// (grey, underlined). small is for a button inside a line of text or a card.
// A link that looks like a button takes the same classes through
// buttonClass.
//
// Send and Stop under the message box are the one exception (.go): the
// mockup's ink button joined to the "how to send" menu as one split control,
// whose size and corners the four looks do not have.
export type ButtonKind = 'primary' | 'secondary' | 'quiet' | 'link';

export const buttonClass = (kind: ButtonKind, small?: boolean, className?: string) =>
  `${kind === 'link' ? 'link-btn' : `btn btn-${kind}${small ? ' btn-sm' : ''}`}${className ? ` ${className}` : ''}`;

// accent marks the one orange action of a screen (Apply): a primary button in
// the accent colour. Orange is for the moment, so at most one per screen.
export const Button: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { kind: ButtonKind; small?: boolean; accent?: boolean }
> = ({ kind, small, accent, className, type = 'button', ...rest }) => (
  <button type={type} className={buttonClass(kind, small, accent ? `btn-accent${className ? ` ${className}` : ''}` : className)} {...rest} />
);

// FoldButton folds a side column to a thin strip and back. The icon points the
// way the column will move.
export const FoldButton: React.FC<{ folded: boolean; name: string; onToggle: () => void }> = ({ folded, name, onToggle }) => (
  <button
    type="button"
    className="icon-btn col-fold"
    onClick={onToggle}
    aria-expanded={!folded}
    aria-label={folded ? `Show ${name}` : `Hide ${name}`}
    title={folded ? `Show ${name}` : `Hide ${name}`}
  >
    {folded ? <FoldOpenIcon /> : <FoldCloseIcon />}
  </button>
);

// NewButton is the one "+ New" button beside each column or page header
// wherever a screen creates something.
export const NewButton: React.FC<{
  label: string;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}> = ({ label, onClick, disabled, className }) => (
  <Button kind="quiet" className={className} onClick={onClick} disabled={disabled} aria-label={label} title={label}>
    <PlusIcon />
    New
  </Button>
);

// SaveReset is the one Save and Reset pair on every page that edits
// something. Reset appears only while there are unsaved changes and restores
// what is stored. Labels are always "Save" and "Reset".
export const SaveReset: React.FC<{
  dirty: boolean;
  saving?: boolean;
  canSave?: boolean;
  onSave: () => void;
  onReset: () => void;
  small?: boolean;
  hideCleanSave?: boolean;
  saveClassName?: string;
  resetClassName?: string;
}> = ({
  dirty,
  saving = false,
  canSave = true,
  onSave,
  onReset,
  small,
  hideCleanSave = false,
  saveClassName,
  resetClassName,
}) => {
  if (!dirty && hideCleanSave) return null;
  return (
    <span className="save-reset">
      {dirty && (
        <Button
          kind="secondary"
          small={small}
          className={`pg-reset${resetClassName ? ` ${resetClassName}` : ''}`}
          disabled={saving}
          onClick={onReset}
        >
          Reset
        </Button>
      )}
      {(dirty || !hideCleanSave) && (
        <Button
          kind="primary"
          small={small}
          className={`pg-save${saveClassName ? ` ${saveClassName}` : ''}`}
          disabled={saving || !dirty || !canSave}
          onClick={onSave}
        >
          {saving ? 'Saving…' : 'Save'}
        </Button>
      )}
    </span>
  );
};

// KindPill is the small grey pill naming what a row is: an agent's session or
// a command. No vendor or model.
// title is its hover, such as the session's agent's name.
export const KindPill: React.FC<{ kind: 'agent' | 'command'; title?: string }> = ({ kind, title }) => (
  <span className="chip kind-pill" title={title || undefined}>
    {kind}
  </span>
);

// FieldLabel is a form field's name, in both dialogs. A field the form
// accepts empty says "(optional)" after its name, muted: drawn here only, so
// every optional field is marked one way. A required one carries no mark. help is
// what the field is for, on hover over the label; its control gets the same text,
// for a screen reader.
export const FieldLabel: React.FC<{ name: string; optional?: boolean; id?: string; help?: string }> = ({ name, optional, id, help }) => (
  <span id={id} title={help}>
    {name}
    {optional && (
      <>
        {' '}
        <span className="dim field-optional">(optional)</span>
      </>
    )}
  </span>
);
