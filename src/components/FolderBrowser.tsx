import React, { useEffect, useRef, useState } from 'react';
import { composing } from '../utils/composing';
import { badFolderName, childPath, FolderListing } from '../data/folderBrowse';
import { Button } from './Controls';
import { Dialog, DialogActions } from './Dialog';
import { FolderIcon, PlusIcon } from './Icons';
import { Notice } from './Notice';
import { LOADING } from '../words';

export interface FolderBrowserProps {
  // Where it opens: a path, or none for the machine's home.
  start?: string;
  // The machine's runner lists a folder (no path: its home).
  listFolder: (path?: string, signal?: AbortSignal) => Promise<FolderListing>;
  // The machine's runner makes name inside path; resolves to the new path.
  // Absent: no New folder.
  makeFolder?: (path: string, name: string, signal?: AbortSignal) => Promise<string>;
  // Use this folder: the folder shown.
  onPick: (path: string) => void;
  onCancel: () => void;
}

// The parts of a path, each with the path it goes up to. Inside the home,
// the home is the first part and reads "~".
export function pathParts(path: string, home: string): { label: string; path: string }[] {
  const h = home.replace(/\/+$/, '');
  if (h && (path === h || path.startsWith(`${h}/`))) {
    const out = [{ label: '~', path: h }];
    let at = h;
    for (const p of path.slice(h.length).split('/').filter(Boolean)) {
      at = `${at}/${p}`;
      out.push({ label: p, path: at });
    }
    return out;
  }
  const out = [{ label: '/', path: '/' }];
  let at = '';
  for (const p of path.split('/').filter(Boolean)) {
    at = `${at}/${p}`;
    out.push({ label: p, path: at });
  }
  return out;
}

// Choose a folder, over the New session dialog: the folder shown as parts at
// the top (a part goes up to it), a ".." row that goes up one level (none at
// the machine's root), its child folders (one click goes into it), and
// + New folder at the end. It only picks a folder; the dialog starts the
// session.
export const FolderBrowser: React.FC<FolderBrowserProps> = ({ start, listFolder, makeFolder, onPick, onCancel }) => {
  const [shown, setShown] = useState<FolderListing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // New folder: the name being typed (null: closed), and its own error.
  const [newName, setNewName] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [makeError, setMakeError] = useState<string | null>(null);
  // Only the latest listing asked for is shown: a slow answer to an earlier
  // click does not replace a later one, and in-flight polls are aborted on a
  // newer listing or when the picker closes.
  const asked = useRef(0);
  const listAbort = useRef<AbortController | null>(null);
  const makeAbort = useRef<AbortController | null>(null);
  // Where focus goes once the next render is on the page. Each control that
  // had it is replaced (a listing) or disabled (while busy), so it is put
  // back on purpose rather than left on the page body.
  const focusNext = useRef<'list' | 'home' | 'new' | 'name' | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const homeRef = useRef<HTMLButtonElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const at = focusNext.current;
    if (!at) return;
    focusNext.current = null;
    const list = listRef.current;
    const el =
      at === 'home'
        ? homeRef.current
        : at === 'name'
          ? nameRef.current
          : at === 'new'
            ? list?.querySelector<HTMLElement>('.fd-new')
            : (list?.querySelector<HTMLElement>('button:not(:disabled)') ?? list);
    el?.focus();
  });

  const go = (path?: string) => {
    listAbort.current?.abort();
    const controller = new AbortController();
    listAbort.current = controller;
    const n = ++asked.current;
    setLoading(true);
    setError(null);
    listFolder(path, controller.signal).then(
      (l) => {
        if (listAbort.current === controller) listAbort.current = null;
        if (n !== asked.current) return;
        setShown(l);
        setLoading(false);
        setNewName(null);
        setMakeError(null);
        // The list's first control: "..", else the first folder, else New folder.
        focusNext.current = 'list';
      },
      (err: Error) => {
        if (listAbort.current === controller) listAbort.current = null;
        if (n !== asked.current) return;
        setError(err.message);
        setLoading(false);
        focusNext.current = 'home';
      }
    );
  };
  useEffect(() => {
    go(start || undefined);
    return () => {
      asked.current++;
      listAbort.current?.abort();
      listAbort.current = null;
      makeAbort.current?.abort();
      makeAbort.current = null;
    };
    // Opened once; it reopens to start again.
  }, []);

  // The folder is made inside the one shown, and the list moves into it.
  const make = async () => {
    // While a listing loads, the folder shown is about to change: nothing is
    // made in it.
    if (!shown || newName === null || making || loading) return;
    const bad = badFolderName(newName);
    if (bad) {
      setMakeError(bad);
      return;
    }
    const n = asked.current;
    makeAbort.current?.abort();
    const controller = new AbortController();
    makeAbort.current = controller;
    setMaking(true);
    setMakeError(null);
    try {
      const made = await makeFolder!(shown.path, newName.trim(), controller.signal);
      if (n !== asked.current) return;
      setMaking(false);
      go(made);
    } catch (err) {
      if (n !== asked.current) return;
      setMakeError((err as Error).message);
      setMaking(false);
      focusNext.current = 'name';
    } finally {
      if (makeAbort.current === controller) makeAbort.current = null;
    }
  };

  const busy = loading || making;
  // Hidden folders (a name starting with ".") are left out of the list. A
  // hidden path typed in the field still opens, and still lists.
  const visible = shown ? shown.folders.filter((f) => !f.startsWith('.')) : [];
  return (
    <Dialog title="Choose a folder" onClose={onCancel} className="folder-dialog">
      <div className="fd-path" aria-label="Folder shown">
        {shown
          ? pathParts(shown.path, shown.home).map((p, i, all) => (
              <React.Fragment key={p.path}>
                {i > 0 && all[i - 1].label !== '/' && <span className="crumb-sep">/</span>}
                <button type="button" className={`crumb${i === all.length - 1 ? ' on' : ''}`} disabled={busy} onClick={() => go(p.path)} title={p.path}>
                  {p.label}
                </button>
              </React.Fragment>
            ))
          : <span className="nd-note">{loading ? LOADING : start}</span>}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {error && (
        <div className="nd-recent">
          <button type="button" ref={homeRef} className="pick fd-home" onClick={() => go(undefined)}>
            <FolderIcon />
            <span className="fd-name">~</span>
          </button>
        </div>
      )}
      {shown && !error && (
        <div className="nd-recent fd-list" role="list" aria-label="Folders" ref={listRef} tabIndex={-1}>
          {shown.parent && (
            <button
              type="button"
              role="listitem"
              className="pick fd-up"
              title={shown.parent}
              aria-label="Up one level"
              disabled={busy}
              onClick={() => go(shown.parent)}
            >
              <FolderIcon />
              <span className="fd-name">..</span>
            </button>
          )}
          {visible.map((f) => (
            <button
              type="button"
              role="listitem"
              key={f}
              className="pick fd-child"
              title={childPath(shown.path, f)}
              disabled={busy}
              onClick={() => go(childPath(shown.path, f))}
            >
              <FolderIcon />
              <span className="fd-name">{f}</span>
            </button>
          ))}
          {visible.length === 0 && <div className="nd-note fd-empty">No folders here.</div>}
          {shown.more && <div className="nd-note fd-more">The list is cut.</div>}
          {makeFolder &&
            (newName === null ? (
              <Button kind="quiet" small className="fd-new" disabled={busy} onClick={() => setNewName('')}>
                <PlusIcon />
                New folder
              </Button>
            ) : (
              <div className="nd-frow fd-new-row">
                <input
                  name="new-folder"
                  ref={nameRef}
                  type="text"
                  aria-label="New folder name"
                  aria-invalid={makeError ? true : undefined}
                  className={makeError ? 'invalid' : undefined}
                  value={newName}
                  autoFocus
                  disabled={busy}
                  onChange={(e) => {
                    setNewName(e.target.value);
                    setMakeError(null);
                  }}
                  onKeyDown={(e) => {
                    if (composing(e.nativeEvent)) return;
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void make();
                    } else if (e.key === 'Escape') {
                      // Esc closes the name box, not the picker.
                      e.preventDefault();
                      setNewName(null);
                      setMakeError(null);
                      focusNext.current = 'new';
                    }
                  }}
                  placeholder="Folder name"
                  spellCheck={false}
                  autoComplete="off"
                />
                <Button kind="secondary" small className="fd-make" disabled={busy} onClick={() => void make()}>
                  {making ? 'Making…' : 'Make'}
                </Button>
              </div>
            ))}
          {makeError && <Notice kind="error" className="fd-make-error">{makeError}</Notice>}
        </div>
      )}
      <DialogActions>
        <Button kind="primary" className="fd-use" disabled={!shown || busy || !!error} onClick={() => shown && onPick(shown.path)}>
          Use this folder
        </Button>
      </DialogActions>
    </Dialog>
  );
};
