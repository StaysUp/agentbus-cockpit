import React, { useEffect, useId, useRef, useState } from 'react';
import { FolderInfo, folderName, foldersToOffer, lastMachine, RECENT_KEEP } from '../data/folders';
import { machineName, machinesFor, whyOnNone } from '../data/machines';
import { Harness, RunnerInfo, SavedAgent, SessionSetup } from '../types';
import { agentLine, agentTip } from './AgentsDialog';
import { Button, Combo, ComboChoice, FieldLabel, Select } from './Controls';
import { Dialog, DialogActions, DialogBody } from './Dialog';
import { FolderListing } from '../data/folderBrowse';
import { FolderBrowser } from './FolderBrowser';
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
  // the machine picked, in a folder on it. One the agent cannot run on is not
  // offered. Empty or absent: none is known,
  // and the folder is a path on the one AgentBus runs on.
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
// start here. With no harness list, every harness can.
const canStart = (a: SavedAgent, hs?: Harness[] | null) => !hs || hs.some((h) => h.name === a.harness && h.found);
const usualAgent = (list: SavedAgent[], hs: Harness[] | null | undefined, asked: string) =>
  list.some((a) => a.id === asked && canStart(a, hs)) ? asked : (list.find((a) => canStart(a, hs))?.id ?? '');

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
  if (/has no folders of its own|folder_ref|machines are online/i.test(message))
    return 'This service cannot use that folder. Pick one the field lists.';
  return null;
}

// The folder a new session starts in: a listed folder by its reference, or
// a path typed for the machine picked.
type Where = { ref: string; machine?: string } | { path: string };

// A new session is a saved agent and one folder, with an optional name and an
// optional first message. The session works in the folder itself.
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
  const usable = machineList ?? [];
  // What is known as it opens: the agents, with the harnesses where they are read.
  const [known] = useState(() => (savedAgents && (harnessList !== undefined || !loadHarnesses) ? savedAgents : null));
  const [agents, setAgents] = useState<SavedAgent[] | null>(known);
  const [harnesses, setHarnesses] = useState<Harness[] | undefined>((known && harnessList) || undefined);
  // The list it opened with stands when reading it again fails.
  const [knownHarnesses] = useState(harnesses);
  const [agentsError, setAgentsError] = useState<string | null>(null);
  const [agent, setAgent] = useState(() => (known ? usualAgent(known, harnessList, initialAgent ?? '') : (initialAgent ?? '')));
  const chosen = agents?.find((a) => a.id === agent);
  const byMachine = usable.length > 0;
  // Only machines the agent can run on are offered. Where there is none, why.
  const offered = machinesFor(chosen, usable);
  const whyNone = whyOnNone(chosen, usable);
  // The machine: of those offered, the one used last while it is online, else the
  // first online one. Picked once, when the list first has one, unless the person
  // chose, and again when the agent cannot run on it.
  const firstMachine = (list: RunnerInfo[]) => {
    const on = list.filter((m) => m.online);
    const last = lastMachine();
    return (on.find((m) => m.id === last) ?? on[0])?.id ?? '';
  };
  const [machineSet, setMachine] = useState('');
  // Known in the render that first has the machines, so no list is drawn for none.
  const fits = !usable.some((m) => m.id === machineSet) || offered.some((m) => m.id === machineSet);
  const machine = (fits && machineSet) || firstMachine(offered);
  useEffect(() => {
    // The folder was one of the machine that is let go.
    if (machineSet && machineSet !== machine) setWhere(null);
    setMachine(machine);
  }, [machine]);
  const picked = offered.find((m) => m.id === machine);
  // The folders of the machine picked, the one used last first; all of them
  // where no machine is known.
  const folders = foldersToOffer(byMachine ? allFolders.filter((f) => f.machine === machine) : allFolders);
  // Before both are read, any list would be another one a moment later. An empty
  // one waits for a read on its way.
  const reading = !noMachines && (!folderList || !machineList || (!!foldersReading && folders.length === 0));
  // No folder is picked for the person: the session runs where they say,
  // so Start waits for a listed folder or a typed path. A
  // listed folder that leaves the list is dropped.
  const [where, setWhere] = useState<Where | null>(null);
  const folderKey = folders.map((f) => f.ref).join(',');
  useEffect(() => {
    setWhere((cur) => (cur && 'ref' in cur && !folders.some((f) => f.ref === cur.ref) ? null : cur));
    // folders is derived from allFolders and machine each render.
  }, [folderKey]);
  // Another machine holds other folders: the folder is picked again.
  const pickMachine = (m: string) => {
    if (m !== machine) setWhere(null);
    setMachine(m);
  };
  // Browse opens at the typed path, else at the machine's home.
  const [browsing, setBrowsing] = useState(false);
  // The picker lists one machine's folders: when the dialog's machine
  // changes (picked, or first known once the machines load), it closes.
  useEffect(() => setBrowsing(false), [machine]);
  // Two folders of one name show the folders before it.
  const labelOf = (f: FolderInfo) => folderName(f, folders, folderPaths);
  // The field shows the folder as the dropdown does: a listed folder by its
  // name, a path as typed.
  const whereText = () => {
    if (!where) return '';
    if ('path' in where) return where.path;
    const f = folders.find((x) => x.ref === where.ref);
    return f ? labelOf(f) : where.ref;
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
  const found = (a: SavedAgent) => canStart(a, harnesses);

  // A list of agents read: the one picked stays while it is there and can start.
  const take = (list: SavedAgent[], hs: Harness[] | undefined) => {
    setAgents(list);
    setAgent((cur) => usualAgent(list, hs, cur));
  };
  useEffect(() => {
    let active = true;
    Promise.all([loadAgents(), loadHarnesses ? loadHarnesses().catch(() => undefined) : Promise.resolve(undefined)]).then(
      ([list, read]) => {
        if (!active) return;
        const hs = read ?? knownHarnesses;
        setHarnesses(hs);
        take(list, hs);
      },
      // The agents it opened with still stand.
      (err: Error) => active && !known && setAgentsError(err.message || 'The agents could not be read.')
    );
    return () => {
      active = false;
    };
  }, [loadAgents, loadHarnesses, known, knownHarnesses]);

  // The agents read again while the form is open: where each can run may have changed.
  useEffect(() => {
    if (savedAgents && agents) take(savedAgents, harnesses);
  }, [savedAgents]);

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

  const hasWhere = !!where && ('ref' in where || where.path.trim() !== '');
  // What is typed is neither a path nor a folder's name: it names no place.
  const isNowhere = !!where && 'path' in where && where.path.trim() !== '' && !isPath(where.path);
  // Not before the machines are read: a typed path is one on the machine picked.
  const machinesReading = !machineList && !noMachines;
  const machineOk = !machinesReading && (!byMachine || (!!picked && picked.online));
  const ready = agent !== '' && hasWhere && !isNowhere && machineOk && !starting;

  const nowhere = tried && isNowhere;
  const bad = nowhere || (tried && !hasWhere);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || !where) {
      setTried(true);
      return;
    }
    setStarting(true);
    setChecking(false);
    setError(null);
    try {
      const at = 'ref' in where ? { folder_ref: where.ref, machine: where.machine } : { folder: where.path.trim(), ...(byMachine ? { machine } : {}) };
      await onStart({ agent, ...at, onChecking: () => setChecking(true) }, name.trim() || undefined);
    } catch (err) {
      setChecking(false);
      const msg = (err as Error).message;
      setError(('path' in where && folderRefusal(msg)) || msg);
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
            placeholder={!agents ? '' : agents.length > 0 ? 'No agent can start here' : 'No agents'}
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
              placeholder={!byMachine ? LOADING : offered.length > 0 ? 'Pick a machine' : 'No machine can run this agent'}
              disabled={offered.length === 0}
              options={offered.map((m) => ({
                value: m.id,
                label: m.name,
                hint: m.online ? undefined : 'offline',
                disabled: !m.online,
              }))}
              onChange={pickMachine}
            />
            {offered.length > 0 && !offered.some((m) => m.online) && (
              <span className="nd-note">
                No machine {offered.length < usable.length && 'this agent can run on '}is online. Run <code>agentbus runner</code> on one.
              </span>
            )}
            {whyNone.map((why) => (
              <Notice kind="warn" key={why}>
                {why}
              </Notice>
            ))}
          </div>
        )}
        <div className="nd-folders">
          <FieldLabel name="Folder" />
          <div className="nd-frow">
            <Combo
              name="folder"
              label="Folder"
              invalid={bad}
              describedBy={nowhere ? errorId : undefined}
              className={bad ? 'invalid' : undefined}
              value={whereText()}
              // A folder's whole name, typed, is that folder.
              onChange={(text) => {
                const [named, ...more] = isPath(text) ? [] : folders.filter((f) => labelOf(f) === text);
                setWhere(named && more.length === 0 ? { ref: named.ref, machine: named.machine } : { path: text });
              }}
              suggestions={[]}
              choices={choices}
              chosen={where && 'ref' in where ? where.ref : undefined}
              onPick={(ref) => setWhere({ ref, machine: folders.find((f) => f.ref === ref)?.machine })}
              max={RECENT_KEEP}
              // A path stands for itself; a name is only a way to find a folder.
              firstMatch={!isPath(whereText())}
              empty={reading ? <Loading /> : undefined}
              placeholder={folders.length > 0 || !folderList ? 'Type a name or a path' : 'Path to a folder'}
            />
            {browseFolder && (
              <Button kind="secondary" small className="nd-browse" aria-label="Browse" disabled={starting || !machineOk || noMachines} onClick={() => setBrowsing(true)}>
                Browse
              </Button>
            )}
          </div>
          {nowhere && (
            <Notice kind="error" className="nd-nowhere" role="alert" id={errorId}>
              <WithCode text="No folder has that name. Pick one, or type a path that starts with `/` or `~/`." />
            </Notice>
          )}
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
          {!hasWhere && tried && (
            <Notice kind="error" className="nd-missing">
              Pick a folder to start.
            </Notice>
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
    {browseFolder && browsing && (
      <FolderBrowser
        start={(where && 'path' in where && where.path.trim()) || undefined}
        listFolder={(path) => browseFolder(browseMachine, path)}
        makeFolder={makeFolder ? (path, n) => makeFolder(browseMachine, path, n) : undefined}
        onPick={(path) => {
          setBrowsing(false);
          setWhere({ path });
        }}
        onCancel={() => setBrowsing(false)}
      />
    )}
    </>
  );
};
