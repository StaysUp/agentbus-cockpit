import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FolderInfo, lastMachine, lastSandbox, recentFolders, rememberSandbox, shortPaths } from '../data/folders';
import { Harness, RunRequest, RunnerInfo, SavedAgent } from '../types';
import { agentLine } from './AgentsDialog';
import { Button, Seg, Select } from './Controls';
import { Dialog, DialogActions } from './Dialog';
import { CloseIcon, PlusIcon } from './Icons';
import { Notice, WithCode } from './Notice';
import { LOADING, PRODUCT, SESSION } from '../words';

interface NewSessionDialogProps {
  // The folders sessions were started in, from the record, newest first:
  // only the given machine's, or all with none. null: the record cannot say
  // (machines are listed, but no session's machine is known), and the
  // folders started from this browser are offered instead.
  recentFolders?: (machine?: string) => string[] | null;
  // The saved agents (GET /api/v0/agents).
  loadAgents: () => Promise<SavedAgent[]>;
  // The harnesses, to say which agents cannot start here. Optional.
  loadHarnesses?: () => Promise<Harness[]>;
  // Starts the session, with its name when one is given. An empty prompt
  // opens the conversation empty, for its first message. Rejects with the
  // API's message when the run is refused.
  onStart: (req: RunRequest, title?: string) => Promise<void>;
  onClose: () => void;
  initialAgent?: string;
  // Opens the agents dialog, to add one.
  onAddAgent?: () => void;
  // The folders the service lists (GET /api/v0/folders), by reference, each
  // with its machine.
  folders?: FolderInfo[];
  // The machines, one runner each (GET /api/v0/runners). A session runs on
  // the machine picked, in a folder on it. Empty or absent: a service that
  // names no machine, where the folder is a path on the one AgentBus runs on.
  machines?: RunnerInfo[];
}

// A refused typed folder, in plain words. The service's own text is written
// for programs (it names fields and endpoints), so the dialog says what the
// person can do instead. Any other refusal shows the service's words.
export function folderRefusal(message: string): string | null {
  if (/not an existing directory|absolute path|no such file|does not exist/i.test(message)) return 'That folder does not exist.';
  if (/machine is offline|machine .* is offline|no machine is online/i.test(message))
    return 'That machine is offline. Run `agentbus runner` on it, or pick another machine.';
  if (/has no folders of its own|folder_ref|connector is not connected|machines are online/i.test(message))
    return 'This service cannot use that folder. Pick one of the folders listed under the field.';
  return null;
}

// The folder a new session starts in: a listed folder by its reference, or
// a path typed for the machine picked.
type Where = { ref: string; machine?: string } | { path: string };

// cleanPath is a typed path as the service cleans it: no repeated, trailing or
// "." parts, and ".." taken back. Two paths that clean the same are one folder.
export function cleanPath(p: string): string {
  const t = p.trim();
  const abs = t.startsWith('/');
  const out: string[] = [];
  for (const part of t.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..' && out.length > 0 && out[out.length - 1] !== '..') out.pop();
    else if (part !== '..' || !abs) out.push(part);
  }
  return (abs ? '/' : '') + out.join('/');
}

// A session works in at most this many folders (the service's limit).
const MAX_FOLDERS = 8;

// A new session is a saved agent and a folder, with an optional name and an
// optional first message. The service isolates it: the session works on its own copy of the folder,
// and nothing reaches the folder until a turn's changes are applied.
export const NewSessionDialog: React.FC<NewSessionDialogProps> = ({
  recentFolders: fromRecord,
  loadAgents,
  loadHarnesses,
  onStart,
  onClose,
  initialAgent,
  onAddAgent,
  folders: allFolders = [],
  machines = [],
}) => {
  const [agents, setAgents] = useState<SavedAgent[] | null>(null);
  const [harnesses, setHarnesses] = useState<Harness[] | undefined>(undefined);
  const [agentsError, setAgentsError] = useState<string | null>(null);
  const [agent, setAgent] = useState(initialAgent ?? '');
  // The machines a session can start on: each runner that reports its
  // machine. A connector from before 0.5 takes no work.
  const usable = machines.filter((m) => m.role !== 'connector' && !!m.machine);
  const byMachine = usable.length > 0;
  // The machine: the one used last while it is online, else the first online
  // one. Picked once, when the list first has one, unless the person chose.
  const firstMachine = (list: RunnerInfo[]) => {
    const on = list.filter((m) => m.online);
    const last = lastMachine();
    return (on.find((m) => m.machine === last) ?? on[0])?.machine ?? '';
  };
  const [machine, setMachine] = useState(() => firstMachine(usable));
  const [machineTouched, setMachineTouched] = useState(false);
  useEffect(() => {
    if (machineTouched || machine !== '') return;
    const m = firstMachine(usable);
    if (m) setMachine(m);
    // usable is derived from machines each render.
  }, [machines, machineTouched, machine]);
  const picked = usable.find((m) => m.machine === machine);
  // Every listed folder, on whichever machine holds it; the recent paths are
  // the machine picked's (all of them on a service that names no machine). At
  // most ten recent paths, newest first, from the record; from this browser
  // only when the record cannot say.
  const folders = allFolders;
  const recent = useMemo(
    () => fromRecord?.(byMachine ? machine : undefined) ?? recentFolders(byMachine ? machine : undefined),
    [fromRecord, byMachine, machine]
  );
  // A listed folder names its machine when there is more than one to start on.
  const machineOf = (f: FolderInfo) => usable.find((m) => m.machine === f.machine);
  const nameMachines = byMachine && usable.length > 1;
  const folderKey = allFolders.map((f) => f.ref).join(',');
  // No folder is picked for the person: the session runs where they say,
  // so Start waits for a listed folder, a recent one or a typed path. A
  // listed folder that leaves the list is dropped.
  // A session at Copy may work in several folders on one machine, side by
  // side in one copy: one row each, + Add folder for the next. The picks sit
  // under the row last focused (the active row) and fill that row. Tab goes
  // from a row's field to its picks, then on to the next row, which takes
  // the picks with it.
  const [wheres, setWheres] = useState<(Where | null)[]>([null]);
  const [active, setActive] = useState(0);
  useEffect(() => {
    setWheres((ws) => ws.map((cur) => (cur && 'ref' in cur && !allFolders.some((f) => f.ref === cur.ref) ? null : cur)));
    // allFolders is a new array each render; its references are the key.
  }, [folderKey]);
  const setRow = (i: number, w: Where | null) => setWheres((ws) => ws.map((x, j) => (j === i ? w : x)));
  const pick = (w: Where) => setRow(Math.min(active, wheres.length - 1), w);
  // Adding or removing a row takes the button that did it away (remove goes
  // with its row; + Add folder at the last row), so focus moves to a row's
  // field, never to the page behind the dialog.
  const rowRefs = useRef<(HTMLInputElement | null)[]>([]);
  const focusRow = useRef<number | null>(null);
  useEffect(() => {
    if (focusRow.current !== null) {
      rowRefs.current[focusRow.current]?.focus();
      focusRow.current = null;
    }
  }, [wheres.length]);
  const addFolder = () => {
    focusRow.current = wheres.length;
    setActive(wheres.length);
    setWheres((ws) => [...ws, null]);
  };
  const removeFolder = (i: number) => {
    const next = Math.max(0, i - 1);
    focusRow.current = next;
    setActive(next);
    setWheres((ws) => ws.filter((_, j) => j !== i));
  };
  // The folders of a session are on one machine. While another row has a
  // folder, the session's machine is set, and a listed folder elsewhere cannot
  // be picked; with no other row filled, picking one picks its machine too.
  const activeRow = Math.min(active, wheres.length - 1);
  const machineSet = wheres.some((w, i) => i !== activeRow && !!w && ('ref' in w || w.path.trim() !== ''));
  const pickFolder = (f: FolderInfo) => {
    if (byMachine && f.machine && f.machine !== machine) {
      setMachineTouched(true);
      setMachine(f.machine);
    }
    pick({ ref: f.ref, machine: f.machine });
  };
  // Another machine holds other folders: typed paths, and listed folders of
  // the machine left, are picked again.
  const pickMachine = (m: string) => {
    setMachineTouched(true);
    if (m !== machine) {
      setWheres((ws) => {
        const kept = ws.filter((cur) => !!cur && 'ref' in cur && cur.machine === m);
        return kept.length > 0 ? kept : [null];
      });
      setActive(0);
    }
    setMachine(m);
  };
  const several = wheres.length > 1;
  // A row shows its folder as the picks show it: a listed folder by its name,
  // a path as typed. One row or several, the same way.
  const rowText = (w: Where | null) => (!w ? '' : 'path' in w ? w.path : (folders.find((f) => f.ref === w.ref)?.name ?? w.ref));
  // The picks show each folder once: a recent path twice in two spellings is
  // one, and a recent path whose last part names a listed folder is that
  // folder, shown by its name. The path stays on its machine, so the name is
  // all the list has to match on.
  const listedNames = new Set(folders.filter((f) => !byMachine || f.machine === machine).map((f) => f.name));
  const recentPicks = recent.filter((f, i) => {
    const c = cleanPath(f);
    if (listedNames.has(c.split('/').pop() ?? '')) return false;
    return recent.findIndex((g) => cleanPath(g) === c) === i;
  });
  // Each shown short: its last part, or enough of the path to tell two apart.
  const recentLabel = shortPaths(recentPicks);
  const [prompt, setPrompt] = useState('');
  const [name, setName] = useState('');
  // The session's mode, remembered per viewer. On (the default): a sandbox,
  // run in a copy of the folder whose changes you apply. Off: the agent works
  // in the folder as it is.
  const [sandbox, setSandbox] = useState(lastSandbox);
  const [starting, setStarting] = useState(false);
  // Start was pressed with something missing: the missing field says so.
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // An agent whose harness the service does not find cannot start here. With
  // no harness list, every agent can be picked; the service says why not.
  const found = (a: SavedAgent) => !harnesses || harnesses.some((h) => h.name === a.harness && h.found);

  useEffect(() => {
    let active = true;
    Promise.all([loadAgents(), loadHarnesses ? loadHarnesses().catch(() => undefined) : Promise.resolve(undefined)]).then(
      ([list, hs]) => {
        if (!active) return;
        setAgents(list);
        setHarnesses(hs);
        const ok = (a: SavedAgent) => !hs || hs.some((h) => h.name === a.harness && h.found);
        setAgent((cur) => (list.some((a) => a.id === cur && ok(a)) ? cur : (list.find(ok)?.id ?? '')));
      },
      (err: Error) => active && setAgentsError(err.message)
    );
    return () => {
      active = false;
    };
  }, [loadAgents, loadHarnesses]);

  const chosen = agents?.find((a) => a.id === agent);
  const filled = (w: Where | null) => !!w && ('ref' in w || w.path.trim() !== '');
  const hasWhere = wheres.every(filled);
  // Several folders are one per row, on one machine: the service refuses the
  // same folder twice, and folders of two machines.
  const keyOf = (w: Where | null) => (!w ? '' : 'ref' in w ? `ref:${w.ref}` : `path:${cleanPath(w.path)}`);
  // A row whose folder an earlier row already has is refused in place.
  const isDup = (i: number) => filled(wheres[i]) && wheres.slice(0, i).some((x) => keyOf(x) === keyOf(wheres[i]));
  const twice = several && wheres.some((_, i) => isDup(i));
  const rowMachines = new Set(wheres.flatMap((w) => (w && 'ref' in w && w.machine ? [w.machine] : [])));
  const mixed = several && rowMachines.size > 1;
  const rowsOk = !twice && !mixed;
  const machineOk = !byMachine || (!!picked && picked.online);
  const ready = agent !== '' && hasWhere && rowsOk && machineOk && !starting;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) {
      setTried(true);
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const one = wheres[0]!;
      const at = several
        ? {
            folders: wheres.map((w) => ('ref' in w! ? { folder_ref: w.ref } : { folder: w!.path.trim() })),
            ...(byMachine ? { machine } : [...rowMachines].length > 0 ? { machine: [...rowMachines][0] } : {}),
          }
        : 'ref' in one
          ? { folder_ref: one.ref, machine: one.machine }
          : { folder: one.path.trim(), ...(byMachine ? { machine: machine } : {}) };
      rememberSandbox(sandbox);
      await onStart({ agent, ...at, sandbox, prompt: prompt.trim() === '' ? '' : prompt }, name.trim() || undefined);
    } catch (err) {
      const msg = (err as Error).message;
      setError((wheres.some((w) => w && 'path' in w) && folderRefusal(msg)) || msg);
      setStarting(false);
    }
  };

  return (
    <Dialog title={`New ${SESSION}`} onClose={onClose} busy={starting} onSubmit={submit} className="session-dialog">
        <label>
          <span>Agent</span>
          <Select
            name="agent"
            label="Agent"
            value={agent}
            disabled={!agents}
            placeholder={agents ? 'No agents' : agentsError ? '' : LOADING}
            options={(agents ?? []).map((a) => ({
              value: a.id,
              label: a.name,
              hint: found(a) ? undefined : 'not installed',
              disabled: !found(a),
            }))}
            onChange={setAgent}
          />
        </label>
        {chosen && <div className="nd-note">{agentLine(chosen, harnesses)}</div>}
        {agentsError && <Notice kind="error">{agentsError}</Notice>}
        {agents && agents.length === 0 && (
          <div className="nd-note">
            No agents yet.{' '}
            {onAddAgent && (
              <Button kind="link" className="nd-link" onClick={onAddAgent}>
                Add one
              </Button>
            )}
          </div>
        )}
        {byMachine && (
          <label>
            <span>Machine</span>
            <Select
              name="machine"
              label="Machine"
              value={picked ? machine : ''}
              placeholder="Pick a machine"
              options={usable.map((m) => ({
                value: m.machine!,
                label: m.name,
                hint: m.online ? undefined : 'offline',
                disabled: !m.online,
              }))}
              onChange={pickMachine}
            />
          </label>
        )}
        {byMachine && !usable.some((m) => m.online) && (
          <div className="nd-note">
            No machine is online. Run <code>agentbus runner</code> on one.
          </div>
        )}
        <div className="nd-folders" role="group" aria-labelledby="nd-folders-label">
          <span id="nd-folders-label">{several ? 'Folders' : 'Folder'}</span>
          {wheres.map((w, i) => {
            const dup = isDup(i);
            const bad = dup || (tried && !filled(w));
            const atRow = i === Math.min(active, wheres.length - 1);
            return (
              <React.Fragment key={i}>
                <div className="nd-frow">
                  <input
                    name={i === 0 ? 'folder' : `folder-${i + 1}`}
                    ref={(el) => {
                      rowRefs.current[i] = el;
                    }}
                    type="text"
                    aria-label={several ? `Folder ${i + 1}` : 'Folder'}
                    aria-invalid={bad ? true : undefined}
                    className={bad ? 'invalid' : undefined}
                    value={rowText(w)}
                    onFocus={() => setActive(i)}
                    onChange={(e) => setRow(i, { path: e.target.value })}
                    placeholder={folders.length > 0 || recentPicks.length > 0 ? 'Pick one below, or type a path' : 'Path to a folder'}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  {several && (
                    <button
                      type="button"
                      className="icon-btn nd-remove"
                      aria-label={`Remove folder ${i + 1}`}
                      title="Remove folder"
                      onClick={() => removeFolder(i)}
                    >
                      <CloseIcon />
                    </button>
                  )}
                </div>
                {dup && (
                  <Notice kind="error" className="nd-dup">
                    This folder is already in the list.
                  </Notice>
                )}
                {atRow && (folders.length > 0 || recentPicks.length > 0) && (
                  <div className="nd-recent">
                    {folders.map((f) => {
                      const on = machineOf(f);
                      // A folder on a machine that is offline, or not one a
                      // session can start on, cannot be picked, nor one on
                      // another machine than the session's other folders.
                      const offline = byMachine && (!on || !on.online);
                      const elsewhere = byMachine && machineSet && f.machine !== machine;
                      return (
                        <button
                          type="button"
                          key={f.ref}
                          className={`pick${w && 'ref' in w && w.ref === f.ref ? ' on' : ''}`}
                          title={elsewhere && !offline ? `${f.ref} (a session's folders are on one machine)` : f.ref}
                          disabled={offline || elsewhere}
                          onClick={() => pickFolder(f)}
                        >
                          <code>{f.name || f.ref}</code>
                          {nameMachines && (
                            <span className="nd-machine">
                              {on ? on.name : f.machine}
                              {offline ? ' · offline' : ''}
                            </span>
                          )}
                        </button>
                      );
                    })}
                    {recentPicks.map((f) => (
                      <button
                        type="button"
                        key={f}
                        className={`pick${w && 'path' in w && w.path === f ? ' on' : ''}`}
                        title={f}
                        onClick={() => pick({ path: f })}
                      >
                        <code>{recentLabel.get(f) ?? f}</code>
                      </button>
                    ))}
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
        {hasWhere && !twice && mixed && tried && (
          <Notice kind="error" className="nd-missing">
            All folders of a session are on one machine.
          </Notice>
        )}
        {!hasWhere && tried && (
          <Notice kind="error" className="nd-missing">
            {several ? 'Pick a folder for each row, or remove it.' : 'Pick a folder to start.'}
          </Notice>
        )}
        {sandbox && wheres.length < MAX_FOLDERS && (
          <div className="nd-add">
            <Button kind="quiet" small className="nd-add-folder" onClick={addFolder}>
              <PlusIcon />
              Add folder
            </Button>
            {!several && <span className="nd-note">Work in several folders in one copy.</span>}
          </div>
        )}
        <div className="nd-note">
          {byMachine ? `A folder on ${picked?.name ?? 'the machine picked'}.` : `A folder on the machine ${PRODUCT} runs on.`}
        </div>
        <label className="nd-sandbox">
          <span>Where it runs</span>
          <Seg
            label="Where the session runs"
            dataKey="mode"
            value={sandbox ? 'copy' : 'direct'}
            options={[
              {
                value: 'direct',
                label: 'Direct',
                disabled: several,
                title: several ? 'Direct works in one folder' : undefined,
              },
              { value: 'copy', label: 'Copy' },
              {
                value: 'locked',
                label: 'Locked',
                disabled: true,
                title: 'Coming later: also hides your secrets and holds anything going out',
              },
            ]}
            onChange={(v) => setSandbox(v === 'copy')}
          />
          <div className="nd-note">
            {sandbox
              ? 'Works in a copy. Your folder changes only when you apply.'
              : 'Works in your folder as it is — no copy to apply.'}
          </div>
        </label>
        <label>
          <span>Name (optional)</span>
          <input
            name="name"
            type="text"
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
            placeholder="From the first message"
            autoComplete="off"
          />
        </label>
        <label>
          <span>First message (optional)</span>
          <textarea name="prompt" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </label>
        {prompt.trim() === '' && <div className="nd-note">Empty: write it in the {SESSION}.</div>}
        {error && (
          <Notice kind="error">
            <WithCode text={error} />
          </Notice>
        )}
        <DialogActions>
          <Button kind="primary" type="submit" className="nd-start" disabled={starting || !agents || !machineOk}>
            {starting ? 'Starting…' : 'Start'}
          </Button>
        </DialogActions>
    </Dialog>
  );
};
