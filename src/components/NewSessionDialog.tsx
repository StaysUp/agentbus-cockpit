import React, { useEffect, useId, useRef, useState } from 'react';
import { FolderInfo, folderName, foldersToOffer, lastMachine, RECENT_KEEP } from '../data/folders';
import { machineName } from '../data/machines';
import { agentMode } from '../data/agentMode';
import { Harness, RunnerInfo, SavedAgent, SessionSetup } from '../types';
import { agentLine, agentTip } from './AgentsDialog';
import { Button, Combo, ComboChoice, FieldLabel, Select } from './Controls';
import { Dialog, DialogActions, DialogBody } from './Dialog';
import { FolderListing } from '../data/folderBrowse';
import { FolderBrowser } from './FolderBrowser';
import { CloseIcon, PlusIcon } from './Icons';
import { Loading, Notice, WithCode } from './Notice';
import { LOADING, SESSION } from '../words';

interface NewSessionDialogProps {
  // The saved agents (GET /api/v0/agents).
  loadAgents: () => Promise<SavedAgent[]>;
  // The harnesses, to say which agents cannot start here. Optional.
  loadHarnesses?: () => Promise<Harness[]>;
  // Both as they were last read: the dialog opens with them, whole, and reads
  // them again behind it. Absent: not read yet, so it says Loading… first. Null:
  // the harnesses could not be read.
  savedAgents?: SavedAgent[];
  harnessList?: Harness[] | null;
  // Sets the session up (agent, folder, name) and opens its empty
  // conversation, where the first message is sent like every other. Rejects
  // with the API's message when the folder or agent is refused.
  onStart: (req: SessionSetup, title?: string) => Promise<void>;
  onClose: () => void;
  initialAgent?: string;
  // Opens the agents dialog, to add one.
  onAddAgent?: () => void;
  // The folders the runners report (GET /api/v0/folders), by reference, each
  // with its machine: its name is the last part of a path that stays there.
  // null: not read yet.
  folders?: FolderInfo[] | null;
  // The folders are being read again: a machine with none listed may have some
  // a moment later.
  foldersReading?: boolean;
  // The whole path of a folder, by reference, where a session names it.
  folderPaths?: ReadonlyMap<string, string>;
  // The machines, one runner each (GET /api/v0/runners). A session runs on
  // the machine picked, in a folder on it. Empty or absent: a service that
  // names no machine, where the folder is a path on the one AgentBus runs on.
  // null: not read yet.
  machines?: RunnerInfo[] | null;
  // Why the machines, not read yet, could not be: the API's words. Whose a
  // folder is is then not known, so none is offered.
  machinesError?: string | null;
  onRetryMachines?: () => void;
  // Browse: the machine's runner lists a folder's child folders (no path:
  // its home). Absent: no Browse button.
  browseFolder?: (machine: string | undefined, path?: string) => Promise<FolderListing>;
  // New folder in Browse: the machine's runner makes name inside path, and
  // resolves to the new folder's path. Absent: no New folder.
  makeFolder?: (machine: string | undefined, path: string, name: string) => Promise<string>;
}

// The agent a new session starts on: the one asked for, else the first that can
// start here. With no harness list, every agent can.
const canRun = (a: SavedAgent, hs?: Harness[] | null) => !hs || hs.some((h) => h.name === a.harness && h.found);
const usualAgent = (list: SavedAgent[], hs: Harness[] | null | undefined, asked: string) =>
  list.some((a) => a.id === asked && canRun(a, hs)) ? asked : (list.find((a) => canRun(a, hs))?.id ?? '');

// A path as the service takes one; any other text is a name.
const isPath = (text: string) => /^\s*(\/|~\s*$|~\/)/.test(text);

// A refused typed folder, in plain words. The service's own text is written
// for programs (it names fields and endpoints), so the dialog says what the
// person can do instead. Any other refusal shows the service's words, such as
// for a path over 4096 bytes.
export function folderRefusal(message: string): string | null {
  if (/is a file, not a directory/i.test(message)) return 'That is a file, not a folder.';
  if (/existing directory|no such file|does not exist/i.test(message)) return 'That folder does not exist.';
  if (/machine is offline|machine .* is offline|no machine is online/i.test(message))
    return 'That machine is offline. Run `agentbus runner` on it, or pick another machine.';
  if (/has no folders of its own|folder_ref|connector is not connected|machines are online/i.test(message))
    return 'This service cannot use that folder. Pick one the field lists.';
  return null;
}

// The folder a new session starts in: a listed folder by its reference, or
// a path typed for the machine picked.
type Where = { ref: string; machine?: string } | { path: string };

// cleanPath is a typed path as the service cleans it: no repeated, trailing or
// "." parts, and ".." taken back. Two paths that clean the same are one folder.
function cleanPath(p: string): string {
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
  loadAgents,
  loadHarnesses,
  savedAgents,
  harnessList,
  onStart,
  onClose,
  initialAgent,
  onAddAgent,
  folders: folderList = [],
  foldersReading,
  folderPaths,
  machines: machineList = [],
  machinesError,
  onRetryMachines,
  browseFolder,
  makeFolder,
}) => {
  const noMachines = !machineList && !!machinesError;
  const allFolders = (!noMachines && folderList) || [];
  const machines = machineList ?? [];
  // What is known as it opens: the agents, with the harnesses where they are read.
  const [known] = useState(() => (savedAgents && (harnessList !== undefined || !loadHarnesses) ? savedAgents : null));
  const [agents, setAgents] = useState<SavedAgent[] | null>(known);
  const [harnesses, setHarnesses] = useState<Harness[] | undefined>((known && harnessList) || undefined);
  // The list it opened with stands when reading it again fails.
  const [knownHarnesses] = useState(harnesses);
  const [agentsError, setAgentsError] = useState<string | null>(null);
  const [agent, setAgent] = useState(() => (known ? usualAgent(known, harnessList, initialAgent ?? '') : (initialAgent ?? '')));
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
  const [machineSet, setMachine] = useState('');
  // Known in the render that first has the machines, so no list is drawn for none.
  const machine = machineSet || firstMachine(usable);
  useEffect(() => setMachine(machine), [machine]);
  const picked = usable.find((m) => m.machine === machine);
  // The folders of the machine picked, the one used last first; all of them on
  // a service that names no machine.
  const folders = foldersToOffer(byMachine ? allFolders.filter((f) => f.machine === machine) : allFolders);
  // Before both are read, any list would be another one a moment later. An empty
  // one waits for a read on its way.
  const reading = !noMachines && (!folderList || !machineList || (!!foldersReading && folders.length === 0));
  // No folder is picked for the person: the session runs where they say,
  // so Start waits for a listed folder or a typed path. A
  // listed folder that leaves the list is dropped.
  // A session at Copy may work in several folders on one machine, side by
  // side in one copy: one row each, + Add folder for the next.
  const [wheres, setWheres] = useState<(Where | null)[]>([null]);
  const folderKey = folders.map((f) => f.ref).join(',');
  useEffect(() => {
    setWheres((ws) => ws.map((cur) => (cur && 'ref' in cur && !folders.some((f) => f.ref === cur.ref) ? null : cur)));
    // folders is derived from allFolders and machine each render.
  }, [folderKey]);
  const setRow = (i: number, w: Where | null) => setWheres((ws) => ws.map((x, j) => (j === i ? w : x)));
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
    setWheres((ws) => [...ws, null]);
  };
  const removeFolder = (i: number) => {
    focusRow.current = Math.max(0, i - 1);
    setWheres((ws) => ws.filter((_, j) => j !== i));
  };
  // Another machine holds other folders: the folders are picked again.
  const pickMachine = (m: string) => {
    if (m !== machine) setWheres([null]);
    setMachine(m);
  };
  const several = wheres.length > 1;
  // The row Browse is choosing a folder for (null: closed). It opens at the
  // row's typed path, else at the machine's home.
  const [browsing, setBrowsing] = useState<number | null>(null);
  // The picker lists one machine's folders: when the dialog's machine
  // changes (picked, or first known once the machines load), it closes.
  useEffect(() => setBrowsing(null), [machine]);
  const browseStart = (w: Where | null): string | undefined => {
    return (w && 'path' in w && w.path.trim()) || undefined;
  };
  // Two folders of one name show the folders before it.
  const labelOf = (f: FolderInfo) => folderName(f, folders, folderPaths);
  // A row shows its folder as the dropdown does: a listed folder by its name,
  // a path as typed.
  const rowText = (w: Where | null) => {
    if (!w) return '';
    if ('path' in w) return w.path;
    const f = folders.find((x) => x.ref === w.ref);
    return f ? labelOf(f) : w.ref;
  };
  // Every folder to pick, found by its name and, where known, its path. Each
  // names its machine only when there is more than one.
  const holders = byMachine ? usable.length : new Set(folders.map((f) => f.machine)).size;
  const choices: ComboChoice[] = reading
    ? []
    : folders.map((f) => {
        const path = folderPaths?.get(f.ref);
        return {
          value: f.ref,
          label: labelOf(f),
          search: path ? `${f.name}\n${path}` : f.name,
          hint: holders > 1 ? f.machine && machineName(f.machine, usable) : undefined,
          title: path ?? f.ref,
        };
      });
  const [name, setName] = useState('');
  const [starting, setStarting] = useState(false);
  // The machine is checking a typed folder (the service answered 202).
  const [checking, setChecking] = useState(false);
  // Start was pressed with something missing: the missing field says so.
  const [tried, setTried] = useState(false);
  const errorId = useId();
  const [error, setError] = useState<string | null>(null);

  // An agent whose harness the service does not find cannot start here. With
  // no harness list, every agent can be picked; the service says why not.
  const found = (a: SavedAgent) => canRun(a, harnesses);

  useEffect(() => {
    let active = true;
    Promise.all([loadAgents(), loadHarnesses ? loadHarnesses().catch(() => undefined) : Promise.resolve(undefined)]).then(
      ([list, read]) => {
        if (!active) return;
        const hs = read ?? knownHarnesses;
        setAgents(list);
        setHarnesses(hs);
        setAgent((cur) => usualAgent(list, hs, cur));
      },
      // The agents it opened with still stand.
      (err: Error) => active && !known && setAgentsError(err.message || 'The agents could not be read.')
    );
    return () => {
      active = false;
    };
  }, [loadAgents, loadHarnesses, known, knownHarnesses]);

  // The form is drawn whole, once its agents are known: the agent's line and what
  // its mode offers are in it. It does not wait for the machines or the folders,
  // as a path can be typed meanwhile: their fields have their place from the start.
  const whole = !!agents || !!agentsError;
  // Drawn after Loading…, its first field takes the focus the dialog held.
  const [atOnce] = useState(whole);
  const agentField = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (whole && !atOnce) agentField.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled])')?.focus();
  }, [whole, atOnce]);

  const chosen = agents?.find((a) => a.id === agent);
  // Where the session runs is the agent's mode, set in the agent's dialog
  // (his call 2026-12-09: no point of drift). The service picks the workspace
  // from it; an older service is sent it with the workspace. A Direct agent
  // works in one folder.
  const mode = agentMode(chosen);
  const filled = (w: Where | null): w is Where => !!w && ('ref' in w || w.path.trim() !== '');
  const hasWhere = wheres.every(filled);
  // What is typed is neither a path nor a folder's name: it names no place.
  const isNowhere = (w: Where | null) => !!w && 'path' in w && w.path.trim() !== '' && !isPath(w.path);
  // Several folders are one per row, on one machine: the service refuses the
  // same folder twice, and folders of two machines.
  const sameFolder = (a: Where, b: Where) => {
    if ('ref' in a && 'ref' in b) return a.ref === b.ref;
    const aPath = 'path' in a ? a.path : folderPaths?.get(a.ref);
    const bPath = 'path' in b ? b.path : folderPaths?.get(b.ref);
    return aPath !== undefined && bPath !== undefined && cleanPath(aPath) === cleanPath(bPath);
  };
  // A row whose folder an earlier row already has is refused in place.
  const isDup = (i: number) => {
    const row = wheres[i];
    return filled(row) && wheres.slice(0, i).some((earlier) => filled(earlier) && sameFolder(earlier, row));
  };
  const twice = several && wheres.some((_, i) => isDup(i));
  const rowMachines = new Set(wheres.flatMap((w) => (w && 'ref' in w && w.machine ? [w.machine] : [])));
  const mixed = several && rowMachines.size > 1;
  // A Direct agent works in one folder: folders added for another agent wait
  // until all but one are removed.
  const oneOnly = several && mode === 'direct';
  const rowsOk = !twice && !mixed && !oneOnly && !wheres.some(isNowhere);
  // Not before the machines are read: a typed path is one on the machine picked.
  const machinesReading = !machineList && !noMachines;
  const machineOk = !machinesReading && (!byMachine || (!!picked && picked.online));
  const ready = agent !== '' && hasWhere && rowsOk && machineOk && !starting;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) {
      setTried(true);
      return;
    }
    setStarting(true);
    setChecking(false);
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
      await onStart({ agent, ...at, ...(mode ? { mode } : {}), onChecking: () => setChecking(true) }, name.trim() || undefined);
    } catch (err) {
      setChecking(false);
      const msg = (err as Error).message;
      const typed = wheres.some((w) => w && 'path' in w);
      setError((typed && folderRefusal(msg)) || msg);
      setStarting(false);
    }
  };

  // The picker is drawn beside the form, not inside it, so it is a dialog of
  // its own over this one, and nothing in it submits the form.
  const browseMachine = byMachine ? machine : undefined;
  return (
    <>
    <Dialog title={`New ${SESSION}`} onClose={onClose} busy={starting} onSubmit={submit} className="session-dialog">
      {!whole && <Loading />}
      {whole && (
      <>
      <DialogBody>
        <div className="nd-field" ref={agentField}>
          <FieldLabel name="Agent" />
          <Select
            name="agent"
            label="Agent"
            title="Who does the work in this session."
            value={agent}
            disabled={!agents}
            placeholder={agents ? 'No agents' : ''}
            options={(agents ?? []).map((a) => ({
              value: a.id,
              label: a.name,
              hint: found(a) ? undefined : 'not installed',
              disabled: !found(a),
            }))}
            onChange={setAgent}
          />
          {chosen && <span className="nd-note" title={agentTip(chosen, harnesses, agentLine(chosen, harnesses))}>{agentLine(chosen, harnesses)}</span>}
          {agents && agents.length === 0 && (
            <span className="nd-note">
              No agents yet.{' '}
              {onAddAgent && (
                <Button kind="link" className="nd-link" onClick={onAddAgent}>
                  Add one
                </Button>
              )}
            </span>
          )}
          {agentsError && <Notice kind="error">{agentsError}</Notice>}
        </div>
        {(byMachine || machinesReading) && (
          <div className="nd-field">
            <FieldLabel name="Machine" />
            <Select
              name="machine"
              label="Machine"
              title="Where its turns run."
              value={picked ? machine : ''}
              placeholder={byMachine ? 'Pick a machine' : LOADING}
              disabled={!byMachine}
              options={usable.map((m) => ({
                value: m.machine!,
                label: m.name,
                hint: m.online ? undefined : 'offline',
                disabled: !m.online,
              }))}
              onChange={pickMachine}
            />
            {byMachine && !usable.some((m) => m.online) && (
              <span className="nd-note">
                No machine is online. Run <code>agentbus runner</code> on one.
              </span>
            )}
          </div>
        )}
        <div className="nd-folders" role="group" aria-labelledby="nd-folders-label">
          <FieldLabel id="nd-folders-label" name={several ? 'Folders' : 'Folder'} />
          {wheres.map((w, i) => {
            const dup = isDup(i);
            const nowhere = tried && isNowhere(w);
            const bad = dup || nowhere || (tried && !filled(w));
            return (
              <React.Fragment key={i}>
                <div className="nd-frow">
                  <Combo
                    name={i === 0 ? 'folder' : `folder-${i + 1}`}
                    inputRef={(el) => {
                      rowRefs.current[i] = el;
                    }}
                    label={several ? `Folder ${i + 1}` : 'Folder'}
                    invalid={bad}
                    describedBy={dup || nowhere ? `${errorId}-${i}` : undefined}
                    className={bad ? 'invalid' : undefined}
                    value={rowText(w)}
                    // A folder's whole name, typed, is that folder.
                    onChange={(text) => {
                      const [named, ...more] = isPath(text) ? [] : folders.filter((f) => labelOf(f) === text);
                      setRow(i, named && more.length === 0 ? { ref: named.ref, machine: named.machine } : { path: text });
                    }}
                    suggestions={[]}
                    choices={choices}
                    chosen={w && 'ref' in w ? w.ref : undefined}
                    onPick={(ref) => setRow(i, { ref, machine: folders.find((f) => f.ref === ref)?.machine })}
                    max={RECENT_KEEP}
                    // A path stands for itself; a name is only a way to find a folder.
                    firstMatch={!isPath(rowText(w))}
                    empty={reading ? <Loading /> : undefined}
                    placeholder={folders.length > 0 || !folderList ? 'Type a name or a path' : 'Path to a folder'}
                  />
                  {browseFolder && (
                    <Button
                      kind="secondary"
                      small
                      className="nd-browse"
                      aria-label={several ? `Browse for folder ${i + 1}` : 'Browse'}
                      disabled={starting || !machineOk || noMachines}
                      onClick={() => setBrowsing(i)}
                    >
                      Browse
                    </Button>
                  )}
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
                  <Notice kind="error" className="nd-dup" role="alert" id={`${errorId}-${i}`}>
                    This folder is already in the list.
                  </Notice>
                )}
                {nowhere && (
                  <Notice kind="error" className="nd-nowhere" role="alert" id={`${errorId}-${i}`}>
                    <WithCode text="No folder has that name. Pick one, or type a path that starts with `/` or `~/`." />
                  </Notice>
                )}
              </React.Fragment>
            );
          })}
          {noMachines && (
            <Notice kind="error" className="nd-machines">
              The machines could not be read, so no folder is listed. {/[.!?…]$/.test(machinesError!) ? machinesError : `${machinesError}.`}{' '}
              {onRetryMachines && (
                <Button kind="link" className="nd-retry" onClick={onRetryMachines}>
                  Try again
                </Button>
              )}
            </Notice>
          )}
          {hasWhere && !twice && mixed && tried && (
            <Notice kind="error" className="nd-missing">
              All folders of a session are on one machine.
            </Notice>
          )}
          {oneOnly && (
            <Notice kind="error" className="nd-missing nd-one">
              A Direct agent works in one folder. Remove the others.
            </Notice>
          )}
          {!hasWhere && tried && (
            <Notice kind="error" className="nd-missing">
              {several ? 'Pick a folder for each row, or remove it.' : 'Pick a folder to start.'}
            </Notice>
          )}
          {mode !== 'direct' && wheres.length < MAX_FOLDERS && (
            <div className="nd-add">
              <Button kind="quiet" small className="nd-add-folder" onClick={addFolder}>
                <PlusIcon />
                Add folder
              </Button>
            </div>
          )}
        </div>
        <label>
          <FieldLabel name="Name" optional />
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
      </DialogBody>
      <div className="nd-foot">
        {checking && !error && <div className="nd-note nd-checking">The machine is checking the folder…</div>}
        {error && (
          <Notice kind="error">
            <WithCode text={error} />
          </Notice>
        )}
        <DialogActions>
          <Button kind="primary" type="submit" className="nd-start" disabled={starting || !agents || !machineOk}>
            {checking ? 'Checking…' : starting ? 'Starting…' : 'Start'}
          </Button>
        </DialogActions>
      </div>
      </>
      )}
    </Dialog>
    {browseFolder && browsing !== null && (
      <FolderBrowser
        start={browseStart(wheres[browsing] ?? null)}
        listFolder={(path) => browseFolder(browseMachine, path)}
        makeFolder={makeFolder ? (path, n) => makeFolder(browseMachine, path, n) : undefined}
        onPick={(path) => {
          const i = browsing;
          setBrowsing(null);
          setRow(i, { path });
        }}
        onCancel={() => setBrowsing(null)}
      />
    )}
    </>
  );
};
