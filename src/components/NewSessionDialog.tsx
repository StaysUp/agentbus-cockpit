import React, { useEffect, useId, useRef, useState } from 'react';
import { FolderInfo, folderName, foldersToOffer, RECENT_KEEP } from '../data/folders';
import { machineName, machinesFor, whyNoneRuns, whyOnNone } from '../data/machines';
import { Harness, RunnerInfo, SavedAgent, SessionSetup } from '../types';
import { useMachinesChange } from '../data/useMachinesChange';
import { NoMachines } from './AddMachineDialog';
import { agentLine, agentTip } from './AgentsDialog';
import { Button, Combo, ComboChoice, FieldLabel, Select } from './Controls';
import { Dialog, DialogActions, DialogBody } from './Dialog';
import { FolderListing } from '../data/folderBrowse';
import { FolderBrowser } from './FolderBrowser';
import { Loading, Notice, WithCode } from './Notice';
import { Said } from './Said';
import { LOADING, SESSION } from '../words';

interface NewSessionDialogProps {
  // The saved agents (GET /api/v0/agents).
  loadAgents: () => Promise<SavedAgent[]>;
  // The harnesses, to say which agents cannot start here. Optional.
  loadHarnesses?: () => Promise<Harness[]>;
  // Both as they were last read: the dialog opens with them and reads them again
  // behind it. With no agents read yet it says Loading… first. Null: the harnesses
  // could not be read.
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
  // Opens Add machine. Given only while there is no machine.
  onAddMachine?: () => void;
  // The folders the runners report (GET /api/v0/folders), by reference, each
  // with its machine: its name is the last part of a path that stays there.
  // null: not read yet.
  folders?: FolderInfo[] | null;
  // The folders are being read again: a machine with none listed may have some
  // a moment later.
  foldersReading?: boolean;
  // The whole path of a folder, by reference, where a session names it.
  folderPaths?: ReadonlyMap<string, string>;
  // The machines, one runner each (GET /api/v0/runners). One the agent cannot run
  // on is not offered. Empty or absent: none is known,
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
  // A machine that does not run: the service says what to run on it.
  if (/`agentbus runner/.test(message)) return null;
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

// The folder field's first choice, and what an empty field means.
const SCRATCH = 'A fresh scratch folder';
const FOLDER_HELP = 'Pick one, or type a path.';
const ANY_MACHINE = 'Any machine that can run it';

// A new session is a saved agent. It works in a fresh scratch folder on any machine
// that can run the agent, unless a folder or a machine is picked. A picked folder is
// worked in itself, on its own machine. A name is optional.
export const NewSessionDialog: React.FC<NewSessionDialogProps> = ({
  loadAgents,
  loadHarnesses,
  savedAgents,
  harnessList,
  onStart,
  onClose,
  initialAgent,
  onAddAgent,
  onAddMachine,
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
  // What is known as it opens. The harnesses only say which agents cannot start, so
  // nothing waits for them: a machine just started may take seconds to report.
  const [known] = useState(savedAgents ?? null);
  const [agents, setAgents] = useState<SavedAgent[] | null>(known);
  const [harnesses, setHarnesses] = useState<Harness[] | undefined>(harnessList || undefined);
  const [agentsError, setAgentsError] = useState<string | null>(null);
  // The one picked, while it is there and can start, else the first that can.
  const [agentSet, setAgent] = useState(initialAgent ?? '');
  const agent = agents ? usualAgent(agents, harnesses, agentSet) : agentSet;
  const chosen = agents?.find((a) => a.id === agent);
  const byMachine = usable.length > 0;
  // Only machines the agent can run on are offered. Where there is none, why.
  const offered = machinesFor(chosen, usable);
  const whyNone = whyOnNone(chosen, usable);
  // Of those, why none runs now. With one online and no agent that can start, what the
  // agents lack.
  const notRunning = whyNoneRuns(offered);
  const noAgentCan = agents && !chosen && usable.some((m) => m.online) ? [...new Set(agents.flatMap((a) => a.why ?? []))] : [];
  // The machine the person picked. '' is any that can run the agent, which
  // AgentBus picks as the first turn starts.
  const [machineSet, setMachine] = useState('');
  const asked = offered.some((m) => m.id === machineSet) ? machineSet : '';
  // The folder picked or typed. null: a fresh scratch folder.
  const [where, setPlace] = useState<Where | null>(null);
  // The folder that was picked or typed and can no longer be used. The form says so:
  // it would start in a scratch folder in its place.
  const [lost, setLost] = useState<string | null>(null);
  const setWhere = (w: Where | null) => {
    setLost(null);
    setPlace(w);
  };
  const letGo = () => {
    if (!where) return;
    setLost('path' in where ? where.path : (allFolders.find((f) => f.ref === where.ref)?.name ?? where.ref));
    setPlace(null);
  };
  useEffect(() => {
    if (!byMachine || !machineSet || asked) return;
    // The machine is let go, and a path typed for it.
    setMachine('');
    if (where && 'path' in where) letGo();
  }, [byMachine, machineSet, asked]);
  // The folders to pick, the one used last first: those of the machine picked, else
  // of every one online that can run the agent; all of them where no machine is known.
  const folders = foldersToOffer(
    byMachine ? allFolders.filter((f) => (asked ? f.machine === asked : offered.some((m) => m.online && m.id === f.machine))) : allFolders
  );
  // Before both are read, any list would be another one a moment later. An empty
  // one waits for a read on its way.
  const reading = !noMachines && (!folderList || !machineList || (!!foldersReading && folders.length === 0));
  // A listed folder that leaves the list is dropped.
  const folderKey = folders.map((f) => f.ref).join(',');
  useEffect(() => {
    if (where && 'ref' in where && !folders.some((f) => f.ref === where.ref)) letGo();
    // folders is derived from allFolders and the machine each render.
  }, [folderKey]);
  const hasWhere = !!where && ('ref' in where || where.path.trim() !== '');
  const typedPath = !!where && 'path' in where && isPath(where.path);
  // What is typed is neither a path nor a folder's name: it names no place.
  const isNowhere = hasWhere && !!where && 'path' in where && !typedPath;
  // A path is one on a machine. With a single machine to run on, it is that one.
  const only = offered.length === 1 ? offered[0].id : '';
  // The machine the session is asked for on: a picked folder's own, else the one picked.
  const machine = where && 'ref' in where ? (where.machine ?? '') : asked || (typedPath ? only : '');
  const picked = offered.find((m) => m.id === machine);
  // Another machine holds other folders: the folder is picked again. A path typed
  // before any machine was picked is for the one picked now.
  const pickMachine = (m: string) => {
    if (machine && (m || only) !== machine) letGo();
    setMachine(m);
  };
  // Browse opens at the typed path, else at the machine's home.
  const [browsing, setBrowsing] = useState(false);
  // The picker lists one machine's folders: when the dialog's machine
  // changes (picked, or first known once the machines load), it closes.
  const browseOn = machine || only;
  useEffect(() => setBrowsing(false), [browseOn]);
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
    : [
        { value: 'scratch', label: SCRATCH, last: true },
        ...folders.map((f) => {
          const path = folderPaths?.get(f.ref);
          return {
            value: f.ref,
            label: labelOf(f),
            search: path ? `${f.name}\n${path}` : f.name,
            hint: holders > 1 ? f.machine && machineName(f.machine, usable) : undefined,
            title: path ?? f.ref,
          };
        }),
      ];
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

  useEffect(() => {
    let active = true;
    loadAgents().then(
      (list) => active && setAgents(list),
      // The agents it opened with still stand.
      (err: Error) => active && !known && setAgentsError(err.message || 'The agents could not be read.')
    );
    loadHarnesses?.().then(
      (hs) => active && setHarnesses(hs),
      () => undefined // The list it opened with stands.
    );
    return () => {
      active = false;
    };
  }, [loadAgents, loadHarnesses, known]);

  useMachinesChange(machineList, () => void loadHarnesses?.().then(setHarnesses, () => undefined));

  // The agents read again while the form is open: where each can run may have changed.
  useEffect(() => {
    if (savedAgents && agents) setAgents(savedAgents);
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

  const machinesReading = !machineList && !noMachines;
  // Some machine can take it: the one it is asked for on, else any.
  const machineOk = !byMachine || (machine ? !!picked?.online : offered.some((m) => m.online));
  // A typed path waits for the machines, as it is one on a machine.
  const canPress = !!agents && machineOk && !(machinesReading && typedPath) && !starting;
  // Which machine the typed path is on is not said yet.
  const noHolder = typedPath && byMachine && !machine;
  const ready = agent !== '' && !isNowhere && !noHolder && canPress;

  const nowhere = tried && isNowhere;
  const whose = tried && noHolder;
  const bad = nowhere || whose;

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
      const on = machine ? { machine } : {};
      const at = !where || !hasWhere ? { scratch: 'own' as const, ...on } : 'ref' in where ? { folder_ref: where.ref, ...on } : { folder: where.path.trim(), ...on };
      await onStart({ agent, ...at, onChecking: () => setChecking(true) }, name.trim() || undefined);
    } catch (err) {
      setChecking(false);
      const msg = (err as Error).message;
      setError((typedPath && folderRefusal(msg)) || msg);
      setStarting(false);
    }
  };

  // The picker is drawn beside the form, not inside it, so it is a dialog of
  // its own over this one, and nothing in it submits the form.
  const browseMachine = browseOn || undefined;
  const canBrowse = !machinesReading && !noMachines && (!byMachine || !!offered.find((m) => m.id === browseOn)?.online);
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
              // With no machine online, what is installed is not known.
              hint: found(a) || whyNoneRuns(usable).length > 0 ? undefined : 'not installed',
              title: found(a) ? undefined : a.why?.replace(/`/g, ''),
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
          {noAgentCan.map((why) => (
            <Notice kind="warn" key={why}>
              <Said text={why} />
            </Notice>
          ))}
          {agentsError && <Notice kind="error">{agentsError}</Notice>}
        </div>
        {onAddMachine && !byMachine && !machinesReading && (
          <div className="nd-field">
            <FieldLabel name="Machine" />
            <NoMachines onAdd={onAddMachine} />
          </div>
        )}
        {(byMachine || machinesReading) && (
          <div className="nd-field">
            <FieldLabel name="Machine" />
            <Select
              name="machine"
              label="Machine"
              title="Where its turns run."
              value={picked ? machine : ''}
              placeholder={!byMachine ? LOADING : 'No machine can run this agent'}
              disabled={offered.length === 0}
              options={
                offered.length === 0
                  ? []
                  : [
                      { value: '', label: ANY_MACHINE },
                      ...offered.map((m) => ({
                        value: m.id,
                        label: m.name,
                        hint: m.online ? undefined : 'offline',
                        disabled: !m.online,
                      })),
                    ]
              }
              onChange={pickMachine}
            />
            {notRunning.map((why) => (
              <Notice kind="warn" key={why} className="not-running">
                <Said text={why} />
              </Notice>
            ))}
            {offered.length > 0 && !offered.some((m) => m.online) && notRunning.length === 0 && (
              <span className="nd-note">
                No machine {offered.length < usable.length && 'this agent can run on '}is online. Run <code>agentbus runner</code> on one.
              </span>
            )}
            {whyNone.map((why) => (
              <Notice kind="warn" key={why}>
                <Said text={why} />
              </Notice>
            ))}
          </div>
        )}
        <div className="nd-folders">
          <FieldLabel name="Folder" help={FOLDER_HELP} />
          <div className="nd-frow">
            <Combo
              name="folder"
              label="Folder"
              invalid={bad}
              help={FOLDER_HELP}
              describedBy={bad ? errorId : undefined}
              className={bad ? 'invalid' : undefined}
              value={whereText()}
              // A folder's whole name, typed, is that folder.
              onChange={(text) => {
                const [named, ...more] = isPath(text) ? [] : folders.filter((f) => labelOf(f) === text);
                // A path typed over a picked folder is on the same machine.
                if (isPath(text) && machine) setMachine(machine);
                setWhere(text === '' ? null : named && more.length === 0 ? { ref: named.ref, machine: named.machine } : { path: text });
              }}
              suggestions={[]}
              choices={choices}
              chosen={!hasWhere ? 'scratch' : where && 'ref' in where ? where.ref : undefined}
              onPick={(v) => setWhere(v === 'scratch' ? null : { ref: v, machine: folders.find((f) => f.ref === v)?.machine })}
              max={RECENT_KEEP}
              // A path stands for itself; a name is only a way to find a folder.
              firstMatch={!isPath(whereText())}
              empty={reading ? <Loading /> : undefined}
              placeholder={SCRATCH}
            />
            {browseFolder && (
              <Button kind="secondary" small className="nd-browse" aria-label="Browse" disabled={starting || !canBrowse} title={byMachine && !browseOn ? 'Pick a machine first' : undefined} onClick={() => setBrowsing(true)}>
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
          {whose && (
            <Notice kind="error" className="nd-missing" role="alert" id={errorId}>
              Pick the machine this folder is on.
            </Notice>
          )}
          {lost && (
            <Notice kind="warn" className="nd-lost" role="status">
              {lost} cannot be used now. Pick a folder again, or start in a scratch folder.
            </Notice>
          )}
          {!hasWhere && <span className="nd-note">Its files are cleaned up when you archive the session.</span>}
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
            <Said text={error} />
          </Notice>
        )}
        <DialogActions>
          <Button kind="primary" type="submit" className="nd-start" disabled={!canPress}>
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
          setMachine(browseOn);
          setWhere({ path });
        }}
        onCancel={() => setBrowsing(false)}
      />
    )}
    </>
  );
};
