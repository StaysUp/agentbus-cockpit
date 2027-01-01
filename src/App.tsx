import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { noteAttention } from './utils/tabAttention';
import { composing } from './utils/composing';
import rawSessionsJsonl from '../testdata/sessions-v0.jsonl?raw';
import { AgentsColumn, AgentsPage } from './components/AgentsColumn';
import type { FootProps } from './components/ColumnFoot';
import { ConvoColumn, messageKey, Pending, PendingUpdate, QueuedRow, UnseenSession } from './components/ConvoColumn';
import { AddMachineDialog } from './components/AddMachineDialog';
import { AgentDraft, AgentsDialog, agentTip } from './components/AgentsDialog';
import { AppsPage, AppsApi } from './components/AppsPage';
import { MachinesPage } from './components/MachinesPage';
import { MapPage } from './components/MapPage';
import { useRunners } from './components/RunnersList';
import { usePage, type Nav, type Page } from './page';
import { Loading, Notice, OpenKey } from './components/Notice';
import { UnsentCards } from './components/UnsentCards';
import { NextStep as NextStepHint } from './components/NextStep';
import { nextStep } from './data/nextStep';
import { PRODUCT, SESSION, Sessions, SESSIONS } from './words';
import { useColumns } from './columns';
import { PanelHead } from './components/PanelHead';
import { BackButton } from './components/BackButton';
import { useTabShown } from './data/useTabShown';
import { useHiddenTurnWatch } from './data/useHiddenTurnWatch';
import { ReadError, SecretsApi } from './components/SecretField';
import { ApiKeysPage, LineDrafts } from './components/ApiKeys';
import { AutomationsPage } from './components/AutomationsPage';
import { OpenRun } from './components/RunLink';
import { IntegrationsPage } from './components/IntegrationsPage';
import { TokensPage } from './components/TokensPage';
import { ModelsPage } from './components/ModelsPage';
import { PackagesPage } from './components/PackagesPage';
import { ApiKey, ApiKeysApi, isRoot, listsEverySession } from './data/apiKeys';
import { isUnauthorized } from './data/connection';
import { Again, UnsentText } from './data/unsent';
import { AgentStatus, signInOf } from './components/SignInDot';
import { NewSessionDialog } from './components/NewSessionDialog';
import { RightPanel, usePanelTabs } from './components/RightPanel';
import { recordFileName, saveRecord } from './data/exportRecord';
import { SessionsColumn } from './components/SessionsColumn';
import { ARCHIVE_KINDS, ARCHIVED, ArchiveSaid, eventSaid, saidAfter, useArchive, withSaid } from './data/lifecycle';
import { FolderInfo, folderPaths, FoldersContext } from './data/folders';
import { ReplayDataSource } from './data/ReplayDataSource';
import { applyList, countedIn, isNewerList, ListCursor, StreamedCost, streamedCost } from './data/sessionList';
import { addLiveEvent, LiveTurns, mergeLive, noteEventTime } from './data/liveStatus';
import { addNotes, SessionNotes } from './data/steer';
import { keepRows, turnTotal } from './data/turnRows';
import { goesWith, runningAsks, sessionTitle, startedByYou, workTree } from './data/tree';
import { turnAtWork, turnOver } from './data/turnState';
import { refreshNow } from './utils/useNow';
import { versionLabel } from './utils/format';
import { QueueSource } from './data/jobs';
import { listsOf, useListFeed, useListRead, READ_TRIES } from './data/listEvents';
import { machineName, manyMachines } from './data/machines';
import { loginOfAgent } from './data/agentHome';
import { useQueue } from './data/useJobs';
import { addRun } from './data/shell';
import { sessionAgent } from './data/sessionAgent';
import { agentNames, rememberAgentNames, saidRemoved } from './data/agentNames';
import { startsWithoutWorkspace } from './data/sessionStart';
import { addStreamedCost, addTurnEvents, createEmptyUsage, turnDetail, turnOrigin } from './data/turns';
import {
  CockpitEvent,
  DataSource,
  EventSelection,
  Harness,
  Level,
  RunnerInfo,
  RunRequest,
  SessionSetup,
  SavedAgent,
  SessionDetail,
  SessionEventsOptions,
  SessionList,
  SessionSummary,
  TurnOrigin,
  ShellRun,
  Started,
  SecretStatus,
  SubscriptionList,
  Turn,
  TurnDetail,
  TurnList,
  VersionInfo,
  TurnText,
} from './types';

// Whether page is a page of its own that the source has the routes for:
// Machines needs the runners route. A source without them shows the cockpit at
// that address instead.
function ownPageShown(page: string, d: DataSource): boolean {
  if (page === 'apps') return !!(d.listApps && d.getApp && d.addApp);
  if (page === 'machines') return !!(d.readRunners || d.listRunners);
  if (page === 'agents') return !!d.listAgents;
  if (page === 'models') return !!(d.listSecrets && d.putSecret && d.removeSecret);
  if (page === 'keys') return !!(d.listApiKeys && d.ownApiKey && d.createApiKey && d.updateApiKey && d.apiKeyMade && d.listKeySignIns && d.endKeySignIn);
  if (page === 'automations') return !!d.automations;
  if (page === 'integrations' || page === 'packages') return !!d.integrations;
  if (page === 'tokens') return !!(d.integrations && d.listSecrets && d.putSecret && d.removeSecret);
  return page === 'map';
}

// No folders, the same array each time.
const NO_FOLDERS: FolderInfo[] = [];
// No notes, the same object each time.
const NO_NOTES: SessionNotes = {};
// No pending messages, the same array each time.
const NO_PENDING: Pending[] = [];
// The texts read when a session's turns are read: its newest turns, which the
// chat opens on. Older ones are read as the chat scrolls near them.
const TEXT_EAGER = 20;
// At most this many turn texts are read at once.
const TEXT_AT_ONCE = 4;
// Runs work over items, at most n at a time.
async function inBatches<T>(items: T[], n: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, lane));
}
const againOf = (u: UnsentText): Again => ({ key: u.id, prompt: u.text, agent: u.sent?.agent, maybe: !!u.sent?.maybe });
// A session with no first message yet, open in the conversation: its workspace
// is made, and session is set once its first message started one.
interface Draft {
  id: number;
  // The same new session after another sign-in, whose app counts id anew.
  uid: string;
  req: SessionSetup;
  title?: string;
  session?: string;
  // The workspace made when the dialog started (data/sessionStart.ts). Absent:
  // the service finds it when the first message is sent.
  workspace?: string;
  // A session was picked: it takes the draft's place once it can be drawn.
  leaving?: boolean;
}
const draftOf = (id: number, { draft: uid, req, title, workspace }: NonNullable<UnsentText['setup']>): Draft => ({ id, uid, req, title, workspace });
// The pending list of a draft, before it has a session.
const draftKey = (id: number) => `draft-${id}`;

// How soon a queued turn's text is asked for again after a failed read.
const QUEUED_TEXT_RETRY_MS = 2000;

// The longest wait before the sessions are fetched again after an event.
export const LIST_REFRESH_MS = 500;

// How often the session list is read while no stream is connected to say it
// changed. Slower than the turns: it is the longest list.
export const SESSIONS_POLL_MS = 5000;

// How often a running turn of the shown session is read, to see it end, while
// no stream is connected to say so (data/listEvents.ts). Also how soon a failed
// read of the turns is tried again while one of them runs.
export const TURN_END_POLL_MS = 2000;

// onSubscription says the turn event e ends ran on a subscription, as its
// turn.started held in live says (access absent means subscription), or
// that nothing held says otherwise.
function onSubscription(live: LiveTurns, e: CockpitEvent): boolean {
  const start = live[e.session]?.turn === e.turn ? live[e.session].events.find((x) => x.kind === 'turn.started') : undefined;
  const access = start?.access;
  return access === undefined || access === 'subscription';
}

// A turn to select once the session on screen lists it. open: opened from a
// result card, with the card's error; past is the oldest turn held when an
// older page was last asked for.
interface AwaitedTurn {
  session: string;
  turn: string;
  open?: { error: string; past?: string };
}

// How often the subscriptions are read again, for how much of each plan is
// left (GET /api/v0/subscriptions, usage).
const SUBSCRIPTIONS_EVERY = 60_000;

// Kinds that change a session's summary (agent, folder, open) as the service
// computes it; on these, fetch the sessions again at once.
// A turn's start and end are among them: the row carries the latest turn's
// state, so the list and the header show it with no poll.
const SUMMARY_KINDS = new Set(['session.registered', 'run.started', 'run.ended', 'session.renamed', 'events.dropped', 'turn.started', 'turn.completed']);

// Kinds that change a row of GET /api/v0/turns: a new turn, its end, its
// cost and usage, its state, its model calls, model and reply. On these the
// shown session's turns are read again.
const TURN_LIST_KINDS = new Set([
  'turn.started',
  'turn.completed',
  'model.requested',
  'model.responded',
  'run.started',
  'run.ended',
]);

// Kinds that change what GET /api/v0/turns/{id} says of a turn's text: its
// reply (model.responded), its answers (turn.completed) and a shell turn's
// output (run.ended). A runner can hand its record to control after control
// ended the turn's job, so these can come after the turn already reads
// completed. On each, a text read before it is out of date and is read again.
const TEXT_KINDS = new Set(['model.responded', 'turn.completed', 'run.ended']);

// Kinds that change what a turn's Context tab would read: the turn ended by its
// own completion, or its run closed (a stop or a failure ends that way, with no
// turn.completed). On these the shown turn's Context tab reads again.
const TURN_DATA_KINDS = new Set(['turn.completed', 'turn.ended', 'run.ended']);

// agentNamed says a settings.changed of agents names agent id: its keys are
// agent ids, or id.field such as a_1234.model.
function agentNamed(keys: unknown, id: string): boolean {
  return Array.isArray(keys) && keys.some((k) => k === id || (typeof k === 'string' && k.startsWith(`${id}.`)));
}

// Kinds that change a session's row beside those: its latest turn's state, its
// agent, its workspace. The rows are read again within LIST_REFRESH_MS. A
// call's cost and tokens, and the time of the latest event, are added to the
// row from the event itself, so a running turn's calls read nothing.
const ROW_KINDS = new Set([
  'turn.asked',
  'turn.taken',
  'turn.ended',
  'session.created',
  'session.agent',
  'session.archived',
  'session.status_changed',
  'workspace.created',
]);

// The session control gave the turn's job, on an event of the job itself
// (turn.taken, turn.ended), which carries no session of its own.
function jobSession(event: CockpitEvent): string | undefined {
  const job = event.kind === 'turn.taken' || event.kind === 'turn.ended' ? event.job_session : undefined;
  return typeof job === 'string' && job ? job : undefined;
}

// Whether a streamed event changes the turn list of `session`. A turn a runner
// has taken is in it, working, before its turn.started.
function changesTurns(event: CockpitEvent, session: string): boolean {
  if (event.kind === 'events.dropped') {
    return event.all_sessions === true || (Array.isArray(event.sessions) && (event.sessions as unknown[]).includes(session));
  }
  if (event.kind === 'turn.taken' || event.kind === 'turn.ended') return (jobSession(event) ?? event.session) === session;
  return event.session === session && TURN_LIST_KINDS.has(event.kind);
}

// The session an event is of. turn.ended carries no session: the framework
// keys it on its turn, outside any session's stream, and job_session names the
// session control gave the turn's job. One without job_session is of the
// shown session when its turn is among the shown turns.
function eventSession(event: CockpitEvent, shown: Shown | null): string | undefined {
  const job = jobSession(event);
  if (job) return job;
  if (event.kind !== 'turn.ended') return event.session;
  if (event.session) return event.session;
  if (shown && event.turn && shown.session.turnsList.some((t) => t.id === event.turn)) return shown.session.id;
  return undefined;
}

// The session on screen: its row as it was when its turns were read, its
// turns, the cursor (store, seq) of that turn list, and the turns whose
// events are loaded, by turn id.
interface Shown {
  session: SessionDetail;
  cursor: ListCursor;
  details: Record<string, TurnDetail>;
  // The whole prompt and reply of each shown turn, loaded from the single
  // turn (getTurnText); the turn list carries no text. Keyed by turn id, it
  // survives a turn-list refresh so a turn's text is read once.
  texts: Record<string, TurnText>;
  // The session has older turns than the ones held, not read yet.
  older: boolean;
}

// A session ready to go on screen, and the turn selected in it.
interface NextSession {
  shown: Shown;
  turn: string | null;
  // The session's events streamed since its read began.
  streamed: CockpitEvent[];
}

// How long after the click the session on screen may stay while the one
// picked is read. Then the loading line takes its place, and a session whose
// turns and their text are read is drawn without waiting for more.
export const SLOW_OPEN_MS = 400;
// How long the turns wait for their text, so they are drawn once, whole. Only
// a read that hangs gets this far.
export const TEXT_WAIT_MS = 5000;

// Add streamed events to the loaded turns they belong to.
function mergeIntoDetails(details: Record<string, TurnDetail>, events: CockpitEvent[]): Record<string, TurnDetail> {
  let out = details;
  for (const e of events) {
    const held = e.turn ? out[e.turn] : undefined;
    if (!held) continue;
    const next = addTurnEvents(held, [e]);
    if (next !== held) out = { ...out, [e.turn!]: next };
  }
  return out;
}

// Bump the data revision of the turns a TURN_DATA_KINDS event changes: the one
// it names, or, for an event that carries no turn (a run closing), every turn
// whose events are loaded. The Context tab re-reads on a bump, so it follows the
// turn's live events without a timer.
function bumpTurnRev(cur: Record<string, number>, event: CockpitEvent, details: Record<string, TurnDetail>): Record<string, number> {
  const ids = event.turn ? [event.turn] : Object.keys(details);
  if (ids.length === 0) return cur;
  const next = { ...cur };
  for (const id of ids) next[id] = (next[id] ?? 0) + 1;
  return next;
}

function emptyRow(id: string): SessionSummary {
  return { id, agent: '', client: '', title: id, started: '', last: '', open: false, turns: 0, usage: createEmptyUsage() };
}

interface AppProps {
  // Set here to say which messages the service has not accepted, for whoever
  // holds the sign-in, which may end at any time (data/unsent.ts).
  unsent?: React.MutableRefObject<() => UnsentText[]>;
  // The ones a sign-in that ended left, to put back in their boxes. Read once.
  restored?: UnsentText[];
  // The others it left, whose box another text went back to: offered over the
  // message box until put back or dismissed (onLetGo).
  offered?: UnsentText[];
  onLetGo?: (u: UnsentText) => void;
  // A send ended, by its idempotency key: accepted, or failed with err.
  onSettled?: (key: string, err?: unknown) => void;
  // A new session's first message started it.
  onOpened?: (draft: string, session: string) => void;
  dataSource?: DataSource;
  // Where the data comes from, shown at the foot of the Agents column.
  sourceLabel?: string;
  onDisconnect?: () => Promise<void> | void;
  disconnectLabel?: string;
  // The service's turn queue, when it keeps one: the live turn list that
  // feeds the sessions overview, and stopping a queued or running turn.
  queue?: QueueSource;
}

// App gives every message on its screens a way to open a key it names, and
// what names a run a way to open it.
export const App: React.FC<AppProps> = (props) => {
  const [page, goPage] = usePage();
  const keys = !!props.dataSource && ownPageShown('keys', props.dataSource);
  const openKey = useMemo(() => (keys ? (id: string) => goPage('keys', `#${id}`) : undefined), [keys, goPage]);
  const runs = !!props.dataSource && ownPageShown('automations', props.dataSource);
  const openRun = useMemo(() => (runs ? (id: string) => goPage('automations', `#${id}`) : undefined), [runs, goPage]);
  return (
    <OpenKey.Provider value={openKey}>
      <OpenRun.Provider value={openRun}>
        <Screens {...props} page={page} goPage={goPage} />
      </OpenRun.Provider>
    </OpenKey.Provider>
  );
};

const Screens: React.FC<AppProps & { page: Page; goPage: (to: Page, hash?: string) => void }> = ({ page, goPage, dataSource: propDataSource, sourceLabel, onDisconnect, disconnectLabel, queue, unsent, restored, offered, onLetGo, onSettled, onOpened }) => {
  const [dataSource] = useState<DataSource>(
    () => propDataSource || new ReplayDataSource(rawSessionsJsonl)
  );
  // Says when the turns and the sent messages changed,
  // from the one stream (subscribe, below).
  // Off the cockpit (Apps, Models), and in a hidden tab, the app holds
  // no stream (useTabShown says why). The map keeps it: its nodes come and go with the
  // sessions. Agents keeps it for each agent's status and plan, Automations for its runs. Machines wants it for its machines and its queue,
  // API keys for what ends with a key.
  const pageShown = ownPageShown(page, dataSource);
  const tabShown = useTabShown();
  const streamOn = tabShown && (!pageShown || page === 'agents' || page === 'automations' || page === 'map' || page === 'machines' || page === 'keys');
  const feed = useListFeed(streamOn);
  // The turn list, read again when the feed says so.
  const queueView = useQueue(queue, feed);
  const refreshQueue = queueView?.refresh;

  // Every session from one snapshot, newest activity first. The Sessions
  // column lists all of them, whatever agent is selected: a session can use
  // many agents. null until the first list arrives.
  const [allSessions, setAllSessions] = useState<SessionSummary[] | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);

  // The session on screen, its turns and the turns whose events are loaded.
  // While another one opens it stays, until that one can be drawn whole
  // (putOnScreen).
  const [shown, setShown] = useState<Shown | null>(null);
  // The one owner of "the session on screen". What acts on the conversation
  // (Send, Cancel and Edit, the panel) follows this id, never the selection.
  // The reads that draw a session follow the selection, so they all start at
  // the click.
  const shownId = shown?.session.id ?? null;
  // Each loaded turn's data revision, by turn id: bumped when a streamed event
  // changes what the turn's Context tab would read. That tab depends on it, so it
  // re-reads on the turn's live events.
  const [turnRev, setTurnRev] = useState<Record<string, number>>({});
  const [selectedTurnId, setSelectedTurnId] = useState<string | null>(null);
  // A selection is an action: the nonce changes on every click, so selecting
  // the same event again still reaches the panel.
  const [selection, setSelection] = useState<EventSelection | null>(null);
  const selectEvent = (id: string | null) => setSelection((s) => ({ id, nonce: (s?.nonce ?? 0) + 1 }));

  // The selected level: the session, a turn (selectedTurnId) or a model call in
  // it (selectedCallId, its model.requested id). It opens on the first turn.
  const [level, setLevel] = useState<Level>('turn');
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  // The right panel starts closed, so the chat has the full width. Only a
  // click on a turn or a call opens it (mockup v3, round 15). Picking a
  // session leaves it as it is. Its × and Esc close it.
  const [panelOpen, setPanelOpen] = useState(false);
  const panelOpenRef = useRef(false);
  panelOpenRef.current = panelOpen;
  // Set by the turn panel: collapses its open row, if any, and says so.
  const panelEscRef = useRef<(() => boolean) | null>(null);
  // Leaving the turn level drops the event selection, so coming back opens
  // the turn as it was rather than jumping to an old event.
  const selectSessionLevel = () => {
    setLevel('session');
    setSelection(null);
  };
  // One rule for every way a session gets picked (the list, a session the
  // cockpit started, or a pick made because the shown one left the list):
  // the pick selects the session level. Only the first pick on load keeps
  // the default, turn 1.
  //
  // The session on screen stays until the one picked can be drawn (next,
  // putOnScreen).
  // The selected session, read and not on screen yet.
  const [next, setNext] = useState<NextSession | null>(null);
  const chooseSession = (sessionId: string | null) => {
    setUnopened(null);
    if (!shownId) selectSessionLevel();
    if (sessionId === selectedSessionRef.current) {
      // It could not be read: read it again.
      if (openError !== null) readAgain();
      return;
    }
    // On a page of its own, or a narrow screen's list, no conversation is
    // seen: there is none to keep.
    if (sessionId !== shownId && (pageShown || (columns.narrow && columns.column === 'sessions'))) putOnScreen.current(null);
    setNext(null);
    setOpenError(null);
    setOpens((n) => n + 1);
    setSelectedSessionId(sessionId);
  };
  const readAgain = () => {
    setOpens((n) => n + 1);
    setReloadKey((k) => k + 1);
  };
  // The one place the session on screen changes to another (or to none: null).
  // The header, the chat and the panel change in one drawing, and what belongs
  // to the session left goes with it. failed: the picked one cannot be read,
  // so the draft it was started from gives way to the reason.
  const drawnOnce = useRef(false);
  const putOnScreen = useRef<(to: NextSession | null, failed?: boolean) => void>(() => {});
  putOnScreen.current = (to, failed) => {
    const picked = selectedSessionRef.current;
    if (!to || to.shown.session.id !== shownId) {
      setDraft((d) => (d?.leaving ? null : d));
      if (failed && draft?.session && draft.session === picked) {
        // Text typed since its message was sent goes on in its session.
        const typed = boxes.get(draftKey(draft.id));
        if (typed) boxes.set(picked, typed);
        setDraft(null);
      }
      // A session opens on its own session panel. Only the first one drawn
      // opens on turn 1.
      if (drawnOnce.current) selectSessionLevel();
      setSelectedCallId(null);
    }
    if (to) drawnOnce.current = true;
    setShown(to?.shown ?? null);
    setSelectedTurnId(to?.turn ?? null);
  };
  const selectTurnLevel = (turn: Turn) => {
    setSelectedTurnId(turn.id);
    setLevel('turn');
  };
  const selectCall = (turn: Turn, callId: string) => {
    dropOpening();
    setSelectedTurnId(turn.id);
    setSelectedCallId(callId);
    setLevel('call');
    setSelection(null);
  };
  const openEvent = (turn: Turn, eventId: string) => {
    dropOpening();
    selectTurnLevel(turn);
    selectEvent(eventId);
  };
  // The one click in the chat that opens the panel: a turn.
  const clickTurn = (turn: Turn) => {
    dropOpening();
    selectTurnLevel(turn);
    columns.forward('turn');
  };
  // A failed turn's error line: the turn, on the tab that shows the error whole.
  const openTurnError = (turn: Turn) => {
    panelTabs.setTurnTab('result');
    clickTurn(turn);
  };
  // Which column a narrow screen shows, and its moves (src/columns.ts).
  const columns = useColumns(panelOpen, setPanelOpen);
  const closePanel = () => columns.back('turn');
  const closePanelRef = useRef(closePanel);
  closePanelRef.current = closePanel;
  // The Agents column is a menu on a narrow screen: open or not.
  const [agentsMenu, setAgentsMenu] = useState(false);
  const agentsMenuRef = useRef(false);
  agentsMenuRef.current = agentsMenu && columns.narrow;


  // The agents form: closed (null), or open for a new agent or on one to
  // edit. stale: the agent on edit was changed elsewhere since it opened.
  const [addMachine, setAddMachine] = useState<{ machine?: RunnerInfo } | null>(null);
  const [agentsDialog, setAgentsDialog] = useState<{ edit?: SavedAgent; stale?: boolean } | null>(null);
  // What was typed in the agents form, and in a key's lines on the API keys
  // page, not saved yet: kept while another page is open.
  const agentDraft = useRef<AgentDraft | null>(null);
  const lineDrafts = useRef<LineDrafts>(new Map());
  // The agent saved last: what the service warned of is said above the agents.
  const [savedAgent, setSavedAgent] = useState<SavedAgent | null>(null);
  // Moves when the saved agents changed, by anyone: they are read again.
  const [agentsChanges, setAgentsChanges] = useState(0);
  // The saved agents: the rows of the Agents column, the picker beside Send
  // and each turn's agent name. Read at the start, whenever the agents form
  // closes, after a remove (agentsKey), and on coming back to the cockpit.
  const [agentsKey, setAgentsKey] = useState(0);
  const [savedAgents, setSavedAgents] = useState<SavedAgent[] | undefined>(undefined);
  // The last read of the agents, and the first of the secrets, has failed: the
  // header names the agent without them.
  const [agentsFailed, setAgentsFailed] = useState(false);
  const [secretsFailed, setSecretsFailed] = useState(false);
  // The subscriptions control keeps, for how much of each agent's plan is
  // left: read with the agents. Undefined before the first read, null when
  // the service keeps none.
  const [subs, setSubs] = useState<SubscriptionList | null | undefined>(undefined);
  // The secrets control keeps, for the sign-in dot of an agent on a key:
  // read with the agents, and again on coming back to the cockpit (Models
  // is where a key is set). Undefined before the first read, null when the
  // service keeps none.
  const [secrets, setSecrets] = useState<SecretStatus[] | null | undefined>(undefined);
  // Moves when the secrets must be read again.
  const [secretsReads, setSecretsReads] = useState(0);
  // Reads the subscriptions again now, while the cockpit shows them.
  const readSubsRef = useRef<(() => void) | undefined>(undefined);
  // What every screen calls an agent (data/agentNames.ts). One that left the list
  // keeps its name: from its sessions' rows, else as the list last had it. The list
  // is not whole while a change of it is still to be read, or could not be.
  const namesSeen = useRef<Map<string, string>>(new Map());
  const [agentsRead, setAgentsRead] = useState<number | null>(null);
  const agentsWhole = !!savedAgents && !agentsFailed && agentsRead === agentsChanges;
  const rowNames = JSON.stringify([...new Map((allSessions ?? []).flatMap((s) => (s.agent_id && s.agent_name ? [[s.agent_id, s.agent_name] as const] : [])))].sort());
  const rowsRemoved = JSON.stringify(saidRemoved(allSessions ?? []).sort());
  // Whether the key sees all there is, as a root key does. Undefined until its own
  // row is read: then nothing is said of what is not listed.
  const [seesAll, setSeesAll] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (seesAll !== undefined || !dataSource.ownApiKey) return;
    let active = true;
    dataSource.ownApiKey().then(
      (k) => active && setSeesAll(isRoot(k)),
      () => undefined
    );
    return () => {
      active = false;
    };
    // A read that failed is tried again with the agents.
  }, [dataSource, seesAll, agentsRead]);
  const names = useMemo(
    () =>
      agentNames(savedAgents, new Map([...namesSeen.current, ...(JSON.parse(rowNames) as [string, string][])]), agentsWhole, {
        seesAll,
        removed: new Set(JSON.parse(rowsRemoved) as string[]),
      }),
    [savedAgents, rowNames, agentsWhole, seesAll, rowsRemoved]
  );
  const unseenSession = useCallback((id: string) => seesAll === false && !!allSessions && !allSessions.some((s) => s.id === id), [seesAll, allSessions]);
  const nameOf = (id?: string, harness?: string) => (id ? names.of(id, harness) : undefined);
  // What each part of a saved agent's line is, on hover over its name.
  const tipOf = (id?: string) => {
    const saved = savedAgents?.find((a) => a.id === id);
    return saved ? agentTip(saved) : names.unlisted(id) ? id : undefined;
  };
  // An archived session is hidden by default, shown with "Show archived".
  const [showArchived, setShowArchived] = useState(false);
  // What was said of an archive and is not in the list yet (data/lifecycle.ts),
  // and how many reads of the list have begun.
  const [archiveSaid, setArchiveSaid] = useState<readonly ArchiveSaid[]>([]);
  const listReads = useRef(0);
  // Moves when an archive, or what a machine removed for one, is recorded.
  const [archiveRev, setArchiveRev] = useState(0);
  // saved leaves out an archive still being saved: its confirm and the header
  // say what is stored. The rows show it at once.
  const settledSaid = useMemo(() => archiveSaid.filter((s) => s.settled !== undefined), [archiveSaid]);
  const saved = useMemo(() => withSaid(allSessions ?? [], settledSaid), [allSessions, settledSaid]);
  const sessions = useMemo(() => withSaid(allSessions ?? [], archiveSaid), [allSessions, archiveSaid]);
  // The list shows only the sessions your key started (data/tree.ts): a
  // session another session asked for, a command included, sits
  // under its asker in the tree of asks (data/tree.ts) and is reached from it
  // and from the map. One a step of an automation opened is reached from its run. This is a view filter: the full sessions set still backs
  // selection, titles and the convo. The list can be cut to one agent's
  // sessions (listAgent; null shows all). An archived session is hidden unless
  // "Show archived" is on.
  const [listAgent, setListAgent] = useState<string | null>(null);
  // An agent removed while the list is cut to it: the list shows every agent
  // again, so it never stays empty behind a choice that is gone.
  useEffect(() => {
    if (listAgent !== null && savedAgents && !savedAgents.some((a) => a.id === listAgent)) setListAgent(null);
  }, [listAgent, savedAgents]);
  const ofListAgent = (s: SessionSummary) => startedByYou(s) && (listAgent === null || s.first_agent_id === listAgent);
  const personSessions = useMemo(
    () => sessions.filter((s) => ofListAgent(s) && (showArchived || !s.archived)),
    [sessions, showArchived, listAgent]
  );
  // The session the cockpit opens first: the newest one you started.
  const openFirst = personSessions[0];
  // How many of the listed sessions are set aside, so the list offers the
  // "Show archived" toggle only when there is something behind it.
  const archivedCount = useMemo(() => sessions.filter((s) => ofListAgent(s) && s.archived).length, [sessions, listAgent]);
  // A delivered answer's facts for its reply card: the ask it answers when
  // the turn list has that turn (its message is reply_to): the thread's title when the ask opened it, else
  // its turn's number.
  const replyFacts = (o: TurnOrigin) => {
    const child = o.session ? sessions.find((s) => s.id === o.session) : undefined;
    const askTurn = o.session && o.replyTo ? queueView?.ofSession(o.session).find((t) => t.message === o.replyTo) : undefined;
    const ask = askTurn ? (askTurn.number === 1 && child?.title ? child.title : askTurn.number ? `its turn ${askTurn.number}` : undefined) : undefined;
    return { ask };
  };
  // A session's queued turns, from the turn list already read
  // (queued ones come first): whoever asked for them. The list carries
  // no prompt, so each turn's text is read once, as any turn's text is.
  // null: its read failed, and is tried again.
  const [queuedTexts, setQueuedTexts] = useState<Record<string, string | null>>({});
  const queuedOf = (session: string | null) => (queueView && session ? queueView.ofSession(session) : []).filter((t) => t.state === 'submitted');
  // Read for the session on screen and the one picked.
  const queuedKeys = [...new Set([shownId, selectedSessionId])].flatMap((s) => queuedOf(s).map((t) => `${s}\n${t.id}`)).join(',');
  const queuedRead = useRef<Set<string>>(new Set());
  // A read that failed is tried again QUEUED_TEXT_RETRY_MS later; one that
  // worked is kept and not asked for twice.
  const [textRetry, setTextRetry] = useState(0);
  const textTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (textTimer.current) clearTimeout(textTimer.current);
    },
    []
  );
  useEffect(() => {
    if (!dataSource.getTurnText || queuedKeys === '') return;
    for (const key of queuedKeys.split(',')) {
      const [session, id] = key.split('\n');
      if (queuedRead.current.has(key)) continue;
      queuedRead.current.add(key);
      dataSource.getTurnText(session, id).then(
        (t) => setQueuedTexts((m) => ({ ...m, [key]: t.prompt })),
        () => {
          setQueuedTexts((m) => ({ ...m, [key]: null }));
          queuedRead.current.delete(key);
          textTimer.current ??= setTimeout(() => {
            textTimer.current = null;
            setTextRetry((n) => n + 1);
          }, QUEUED_TEXT_RETRY_MS);
        }
      );
    }
  }, [dataSource, queuedKeys, textRetry]);
  const queuedRows: QueuedRow[] | undefined = queueView
    ? queuedOf(shownId).map((t) => ({ id: t.id, key: t.idempotency_key, agent: t.agent_id ?? t.agent, ahead: t.ahead, notBefore: t.not_before, waitWhy: t.wait_why, retry: t.origin?.kind === 'retry', prompt: queuedTexts[`${shownId}\n${t.id}`] ?? undefined, byOthers: !!t.origin, origin: turnOrigin(t.origin), message: t.message }))
    : undefined;
  const queuedTold = !dataSource.getTurnText || queuedOf(selectedSessionId).every((t) => queuedTexts[`${selectedSessionId}\n${t.id}`] !== undefined);
  const loading = allSessions === null;
  // A session's title, from the sessions the cockpit holds (GET /sessions).
  // Overview views (the queue) name a turn by this session fact, not by its
  // prompt, which the turn list no longer carries.
  const titleOf = useMemo(() => {
    const byId = new Map((allSessions ?? []).map((s) => [s.id, sessionTitle(s)]));
    return (session: string) => byId.get(session);
  }, [allSessions]);
  // Bumped on each snapshot the stream starts from: read the shown session again.
  const [reloadKey, setReloadKey] = useState(0);
  // Bumped when a session's summary changed: fetch the sessions again.
  const [listKey, setListKey] = useState(0);
  // Bumped on every snapshot the stream starts from; a list read begun before
  // it is older than the stream's cursor and is dropped.
  const snapshotGen = useRef(0);

  const selectedSessionRef = useRef<string | null>(null);
  selectedSessionRef.current = selectedSessionId;
  const selectedTurnRef = useRef<string | null>(null);
  selectedTurnRef.current = selectedTurnId;
  const allSessionsRef = useRef<SessionSummary[] | null>(null);
  allSessionsRef.current = allSessions;
  const shownRef = useRef<Shown | null>(null);
  shownRef.current = shown;
  // What each session's turns were given while they worked, by session: from
  // the stream, and read with the turns. It outlives a turn's live events, so a
  // message a turn took stays in it once the turn ends.
  const [notes, setNotes] = useState<Record<string, SessionNotes>>({});
  // The session whose notes were last read as it opened, or failed to be.
  const [notesTold, setNotesTold] = useState<string | null>(null);
  const holdNotes = useCallback((sessionId: string, events: CockpitEvent[]) => {
    setNotes((cur) => {
      const held = cur[sessionId] ?? NO_NOTES;
      const next = addNotes(held, events);
      return next === held ? cur : { ...cur, [sessionId]: next };
    });
  }, []);
  // The one place that lists a session's turns for the screen, and so the one
  // that reads their notes: each turn's once, and again when its state changed or
  // events may have been missed since (feed.missed). notes ends when every turn
  // listed has had its read, or that read failed; it never rejects.
  const notesRead = useRef(new Map<string, { key: string; read: Promise<void> }>());
  const listTurns = useRef<(sessionId: string, older?: boolean) => Promise<{ list: TurnList; notes: Promise<unknown> }>>(null!);
  listTurns.current = async (sessionId, older) => {
    const list = await (older && dataSource.getOlderTurns ? dataSource.getOlderTurns(sessionId) : dataSource.getTurns(sessionId));
    if (!dataSource.getNotes) return { list, notes: Promise.resolve() };
    const reads = notesRead.current;
    // One not started was given nothing. A source with no seqs reads them all.
    const started = list.turns.filter((t) => t.startedSeq);
    const rows = started.length > 0 ? started : list.turns;
    const keyOf = (t: Turn) => `${list.store} ${feed.missed()} ${t.state}`;
    const due = rows.filter((t) => reads.get(`${sessionId}\n${t.id}`)?.key !== keyOf(t));
    if (due.length > 0) {
      const range = started.length > 0 ? { store: list.store, from: due[0].startedSeq, before: rows[rows.indexOf(due[due.length - 1]) + 1]?.startedSeq } : undefined;
      const read = dataSource.getNotes(sessionId, range).then(
        (events) => {
          readTries.current.delete(sessionId);
          holdNotes(sessionId, events);
        },
        (err) => {
          console.warn(`Reading the notes of ${sessionId} failed:`, err);
          for (const t of due) if (reads.get(`${sessionId}\n${t.id}`)?.read === read) reads.delete(`${sessionId}\n${t.id}`);
          retryTurns.current(sessionId, false);
        }
      );
      for (const t of due) reads.set(`${sessionId}\n${t.id}`, { key: keyOf(t), read });
    } else readTries.current.delete(sessionId);
    return { list, notes: Promise.all(rows.map((t) => reads.get(`${sessionId}\n${t.id}`)?.read)) };
  };
  // The service says this turn was given a sent message, and no note held says
  // so. True: the turn is before the oldest one loaded, by the record's order,
  // so the message shows there. Else the turns are listed again, which reads
  // this one's notes.
  const readGiven = useCallback(
    async (sessionId: string, turnId: string): Promise<boolean> => {
      const rows = () => (shownRef.current?.session.id === sessionId ? shownRef.current.session.turnsList : []);
      if (!rows().some((t) => t.id === turnId)) {
        const at = (await dataSource.queuedTurn?.(sessionId, turnId))?.startedSeq;
        const oldest = rows().find((t) => t.startedSeq)?.startedSeq;
        if (at && oldest && at < oldest) return true;
      }
      notesRead.current.delete(`${sessionId}\n${turnId}`);
      refreshTurns.current(sessionId);
      return false;
    },
    [dataSource]
  );
  // Events of the selected session that arrive while its turns load.
  const streamedRef = useRef<CockpitEvent[] | null>(null);
  // Events of each turn whose events are loading, by "session/turn".
  const loadingTurnsRef = useRef<Map<string, CockpitEvent[]>>(new Map());
  // The cursor (store, seq) of the list shown, and the streamed calls it does
  // not count yet. A list's row cost is its own figure plus those calls.
  const listCursorRef = useRef<ListCursor | null>(null);
  const costBufferRef = useRef<StreamedCost[]>([]);

  // Show a list. One from the stream's snapshot always wins and starts the
  // buffer over (the stream resends everything after it). A refresh older than
  // the shown list is ignored. read is the number of the read it came from.
  const takeList = (list: SessionList, read: number | 'stream') => {
    if (read === 'stream') costBufferRef.current = [];
    else if (!isNewerList(listCursorRef.current, list)) return;
    listCursorRef.current = { store: list.store, seq: list.seq };
    const { sessions, buffer } = applyList(list, costBufferRef.current);
    costBufferRef.current = buffer;
    setAllSessions(sessions);
    // An archive after a snapshot is streamed again, so it ends all but a save.
    setArchiveSaid((said) => saidAfter(said, read === 'stream' ? Infinity : read));
  };

  // Read the shown session's turns again. At most one read per session is in
  // flight; events that land meanwhile ask for one more read when it returns,
  // so a busy stream costs one read at a time and the last read is never
  // older than the last event. A list replaces the shown one only if it is
  // for the session still shown and not older (by store and seq).
  // Each shown turn's whole prompt and reply, loaded from the single turn
  // (the list carries neither). Kept by session and turn so an ended turn's
  // text is read once; a running turn is read again, as its reply grows. A
  // recorded source has no getTurnText and carries the text on its rows.
  const turnTexts = useRef<Record<string, TurnText>>({});
  // Counts every drop of cached text. A read that was in flight across a
  // drop may have answered before the event that caused it, so its text is
  // shown but not cached.
  const textDrops = useRef(0);
  const dropTexts = (match: (key: string) => boolean) => {
    textDrops.current++;
    for (const key of Object.keys(turnTexts.current)) if (match(key)) delete turnTexts.current[key];
  };
  //
  // Only the text of a turn on screen, or about to be, is read: the newest
  // TEXT_EAGER turns and every running one when the list is read (the chat
  // opens at its end), and an older turn when the chat scrolls near it
  // (loadNear). At most TEXT_AT_ONCE reads run at once. Every text already
  // cached is used, wherever its turn is. each hears of every text as it comes.
  const loadTexts = useCallback(
    async (sessionId: string, rows: Turn[], want?: ReadonlySet<string>, each?: (id: string, text: TurnText) => void): Promise<Record<string, TurnText>> => {
      const load = dataSource.getTurnText?.bind(dataSource);
      const cache = turnTexts.current;
      const out: Record<string, TurnText> = {};
      const missing: { id: string; ended: boolean }[] = [];
      const eager = new Set(rows.slice(-TEXT_EAGER).map((t) => t.id));
      for (const t of rows) {
        // Only an ended turn's text is cached. A queued turn has no reply
        // yet, and a running turn's reply is still growing. An event that
        // brings more text drops the cached copy (TEXT_KINDS).
        const ended = turnOver(t.state);
        const hit = ended ? cache[`${sessionId}\n${t.id}`] : undefined;
        if (hit) {
          out[t.id] = hit;
          each?.(t.id, hit);
        } else if (load && (want ? want.has(t.id) : eager.has(t.id) || !ended)) missing.push({ id: t.id, ended });
      }
      if (load && missing.length > 0) {
        await inBatches(
          missing,
          TEXT_AT_ONCE,
          async ({ id, ended }) => {
            try {
              const drops = textDrops.current;
              const text = await load(sessionId, id);
              out[id] = text;
              each?.(id, text);
              // Cache only a turn that had ended when the fetch started, so a
              // running turn's text never poisons the ended-turn cache and the
              // final reply is read once the turn ends.
              if (ended && drops === textDrops.current) cache[`${sessionId}\n${id}`] = text;
            } catch (err) {
              console.warn(`Reading turn ${id} text failed:`, err);
            }
          }
        );
      }
      return out;
    },
    [dataSource]
  );
  // The chat scrolled near these turns: read the text of those not read yet,
  // once each, and show it.
  const nearReads = useRef<Set<string>>(new Set());
  const loadNear = useCallback(
    (sessionId: string, ids: string[]) => {
      const s = shownRef.current;
      if (!s || s.session.id !== sessionId) return;
      const want = new Set(ids.filter((id) => !s.texts[id] && !nearReads.current.has(`${sessionId}\n${id}`)));
      if (want.size === 0) return;
      for (const id of want) nearReads.current.add(`${sessionId}\n${id}`);
      const rows = s.session.turnsList.filter((t) => want.has(t.id));
      loadTexts(sessionId, rows, want)
        .then((texts) => setShown((cur) => (cur && cur.session.id === sessionId ? { ...cur, texts: { ...cur.texts, ...texts } } : cur)))
        .finally(() => {
          for (const id of want) nearReads.current.delete(`${sessionId}\n${id}`);
        });
    },
    [loadTexts]
  );

  // The next try of a failed read of the turns, by session. None starts once
  // the app is gone (Sign out), nor does a read that waited for another.
  const turnsRetry = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const readTries = useRef(new Map<string, number>());
  const mounted = useRef(false);
  // Lists the shown session's turns again a while after a read of them or of
  // their notes failed: READ_TRIES times in a row at most, or, for the list
  // itself, as long as a turn runs.
  const retryTurns = useRef<(sessionId: string, whileRunning: boolean) => void>(() => {});
  retryTurns.current = (sessionId, whileRunning) => {
    if (!mounted.current || turnsRetry.current.has(sessionId)) return;
    const tries = (readTries.current.get(sessionId) ?? 0) + 1;
    readTries.current.set(sessionId, tries);
    turnsRetry.current.set(
      sessionId,
      setTimeout(() => {
        turnsRetry.current.delete(sessionId);
        const s = shownRef.current;
        if (s?.session.id !== sessionId) return;
        if (tries < READ_TRIES || (whileRunning && s.session.turnsList.some((t) => turnAtWork(t.state)))) refreshTurns.current(sessionId);
      }, TURN_END_POLL_MS)
    );
  };
  useEffect(() => {
    mounted.current = true;
    const retries = turnsRetry.current;
    return () => {
      mounted.current = false;
      retries.forEach(clearTimeout);
      retries.clear();
    };
  }, []);
  // One read of the shown session's turns at a time: the newest page again
  // (a refresh), or the next older page (the person scrolled up). Asks that
  // come while one runs wait for it, so neither read overwrites the other's
  // rows with an older copy of the list. An older-page ask runs first, then a
  // refresh. The promises of older-page asks settle when their read does.
  const turnReads = useRef<Map<string, { again: boolean; older: (() => void)[] | null }>>(new Map());
  const readTurns = useRef<(sessionId: string, older?: () => void) => void>(() => {});
  readTurns.current = (sessionId: string, older?: () => void) => {
    const reads = turnReads.current;
    const cur = reads.get(sessionId);
    if (cur) {
      if (older) (cur.older ??= []).push(older);
      else cur.again = true;
      return;
    }
    reads.set(sessionId, { again: false, older: null });
    listTurns
      .current(sessionId, !!older)
      .then(async ({ list, notes }) => {
        if (older) {
          // Their notes first, so a turn shows with what it was given; but a
          // read that hangs holds no turn back.
          await Promise.race([notes, new Promise((done) => setTimeout(done, SLOW_OPEN_MS))]);
          // An older page: the list's cursor is the newest page's, as it was
          // read before; the rows shown gain the older ones.
          setShown((s) =>
            s && s.session.id === sessionId && (s.cursor.store === undefined || s.cursor.store === list.store)
              ? { ...s, session: { ...s.session, turnsList: keepRows(s.session.turnsList, list.turns) }, older: !!list.older }
              : s
          );
          return;
        }
        const texts = await loadTexts(sessionId, list.turns);
        // A turn settling (running -> finished/failed/stopped) is discovered
        // through several paths -- a streamed event (turn.ended says its job
        // ended), the end poll while no stream is up, or an events.dropped refresh.
        // Whichever path re-read the list, bump the revision of each loaded
        // turn whose state changed, here at the one place the list is re-read,
        // so the Context tab follows every path and a settled turn
        // is current without each path having to know to bump.
        const prev = shownRef.current;
        let moved: string[] = [];
        if (prev && prev.session.id === sessionId && isNewerList(prev.cursor, list)) {
          const was = new Map(prev.session.turnsList.map((t) => [t.id, t.state]));
          moved = list.turns.filter((t) => was.has(t.id) && was.get(t.id) !== t.state).map((t) => t.id);
          if (moved.length > 0) {
            setTurnRev((cur) => {
              const next = { ...cur };
              for (const id of moved) next[id] = (next[id] ?? 0) + 1;
              return next;
            });
          }
        }
        // A failed fetch leaves a moved turn without a text: its stale
        // running-turn reply must not look complete, and the near-read must
        // try again.
        const missed = moved.filter((id) => !(id in texts));
        for (const id of missed) nearReads.current.delete(`${sessionId}\n${id}`);
        setShown((s) =>
          s && s.session.id === sessionId && isNewerList(s.cursor, list)
            ? {
                ...s,
                session: { ...s.session, turnsList: keepRows(s.session.turnsList, list.turns) },
                cursor: { store: list.store, seq: list.seq },
                texts:
                  Object.keys(texts).length > 0 || missed.length > 0
                    ? (() => {
                        const next = { ...s.texts, ...texts };
                        for (const id of missed) delete next[id];
                        return next;
                      })()
                    : s.texts,
                older: !!list.older,
              }
            : s
        );
      })
      .catch((err) => {
        if (!mounted.current) return;
        console.warn(older ? 'Reading older turns failed:' : 'Reading the turns again failed:', err);
        // The event that asked for this read may be the last one of a turn
        // that still reads running: try again.
        if (!older) retryTurns.current(sessionId, true);
      })
      .finally(() => {
        older?.();
        const st = reads.get(sessionId);
        reads.delete(sessionId);
        const waiting = st?.older ?? [];
        if (!mounted.current) {
          waiting.forEach((w) => w());
          return;
        }
        if (waiting.length > 0) {
          // One older read answers every ask that waited for it.
          readTurns.current(sessionId, () => waiting.forEach((w) => w()));
          if (st?.again) readTurns.current(sessionId);
        } else if (st?.again) readTurns.current(sessionId);
      });
  };
  const refreshTurns = useRef<(sessionId: string) => void>(() => {});
  refreshTurns.current = (sessionId: string) => readTurns.current(sessionId);
  // The person scrolled to the top of the turns held: read the next older
  // page. Settles when that read is done, whatever it found.
  const loadOlderTurns = useCallback(
    (sessionId: string) => new Promise<void>((done) => readTurns.current(sessionId, done)),
    []
  );

  // A turn reads running until its job has ended, a moment after its run's
  // last event (run.ended). turn.ended says so, and reads the list again
  // (changesTurns). While no stream is up, each running turn of the shown
  // session is read alone every TURN_END_POLL_MS, and the list once one has ended.
  const shownSession = shown?.session.id;
  const runningTurns = shown ? shown.session.turnsList.filter((t) => turnAtWork(t.state)).map((t) => t.id).join(',') : '';
  useEffect(() => {
    if (!feed.polled || !shownSession || runningTurns === '' || !dataSource.queuedTurn || !dataSource.subscribe) return;
    let active = true;
    let reading = false;
    const check = async () => {
      if (reading || !active) return;
      reading = true;
      try {
        for (const turn of runningTurns.split(',')) {
          const st = await dataSource.queuedTurn!(shownSession, turn).catch((err) => {
            if (isUnauthorized(err)) {
              active = false;
              clearInterval(id);
            }
            return null;
          });
          if (!active) return;
          if (st?.ended) {
            // The job ended with no event to say so. Read the list again: it
            // now reads the turn as settled, and refreshTurns bumps the turn's
            // revision on that change, so the Context tab re-reads.
            refreshTurns.current(shownSession);
            return;
          }
        }
      } finally {
        reading = false;
      }
    };
    const id = setInterval(check, TURN_END_POLL_MS);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [dataSource, shownSession, runningTurns, feed.polled]);

  // The latest turn of each session with its events, from the stream, for the
  // live status on the session cards and in the chat. Only a source that
  // streams fills it; recorded data has no live status.
  const [liveTurns, setLiveTurns] = useState<LiveTurns>({});
  // The tree of asks, built once from the rows (kept current by the stream)
  // and the turn list: the list's counts, Waiting on and the map all read it.
  const tree = useMemo(() => workTree(sessions, queueView?.ofSession), [sessions, queueView]);
  const liveTurnsRef = useRef<LiveTurns>({});
  const liveReads = useRef<Map<string, Promise<void>>>(new Map());
  // Read a turn's earlier events once, for a turn the stream joined late.
  const backfillLive = useRef<(session: string, turn: string) => Promise<void>>(async () => {});
  backfillLive.current = (session: string, turn: string) => {
    const key = `${session}/${turn}`;
    const running = liveReads.current.get(key);
    if (running) return running;
    const read = dataSource
      .getTurn(session, turn)
      .then((d) => {
        if (!d) return;
        liveTurnsRef.current = mergeLive(liveTurnsRef.current, session, turn, d.events);
        setLiveTurns(liveTurnsRef.current);
      })
      .catch((err) => console.warn(`Reading turn ${turn} failed:`, err))
      .finally(() => liveReads.current.delete(key));
    liveReads.current.set(key, read);
    return read;
  };
  // A session a run holds open has a running turn: read its last running turn.
  const loadOpenTurns = useRef<(sessions: SessionSummary[]) => void>(() => {});
  loadOpenTurns.current = (rows: SessionSummary[]) => {
    for (const row of rows) {
      if (!row.open || liveTurnsRef.current[row.id]) continue;
      dataSource
        .getTurns(row.id)
        .then((list) => {
          const running = list.turns.filter((t) => turnAtWork(t.state)).pop();
          if (running && !liveTurnsRef.current[row.id]) backfillLive.current(row.id, running.id);
        })
        .catch((err) => console.warn(`Reading session ${row.id} failed:`, err));
    }
  };

  // Every session id seen, so a new session refreshes the lists once.
  const knownSessionsRef = useRef<Set<string>>(new Set());
  for (const s of sessions) knownSessionsRef.current.add(s.id);

  // Follow new events while the cockpit itself is on screen in a tab that is
  // shown. Most other pages need no stream, and a tab left hidden gives
  // its stream back (useTabShown): each stream holds one of the browser's
  // few connections to control. Back on the cockpit, the stream starts again
  // from a new snapshot, which reads the list and the shown session again.
  // Once the tab has let its stream go, a turn that ends is seen by reading
  // the session list now and then, so the tab title can still count it.
  useHiddenTurnWatch(dataSource, !tabShown, allSessions);
  // Whether the live stream is up, for the AgentBus card's dot. Undefined
  // before it first says, while the page on screen holds no stream (Apps and
  // Models), and for a source that does not stream: the card then shows the
  // address and no dot.
  const [streamUp, setStreamUp] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (!dataSource.subscribe || !streamOn) return;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let streamDropped = false;
    const unsubscribe = dataSource.subscribe(
      (event) => {
        noteEventTime(event.time);
        refreshNow();
        feed.hear(event);
        // A change of the saved agents has no session: they are read again.
        if (event.kind === 'settings.changed') {
          if (event.setting === 'agents') {
            setAgentsChanges((n) => n + 1);
            // A removed agent's sessions take no more turns: their rows say why.
            setListKey((k) => k + 1);
            setAgentsDialog((d) => (d?.edit && !d.stale && agentNamed(event.keys, d.edit.id) ? { ...d, stale: true } : d));
          }
          return;
        }
        // So do the sessions of a removed machine.
        if (event.kind === 'runner.removed') setListKey((k) => k + 1);
        // A machine changed: the feed reads the runners again (useRunners).
        if (event.kind !== 'events.dropped' && listsOf(event).includes('runners')) return;
        if (event.kind === 'events.dropped') setAgentsChanges((n) => n + 1);
        // An event with no session (turn.asked, turn.ended) is in no session's
        // live turn.
        if (event.session) {
          if (event.kind === 'context.added') holdNotes(event.session, [event]);
          const live = addLiveEvent(liveTurnsRef.current, event);
          if (live.next !== liveTurnsRef.current) {
            liveTurnsRef.current = live.next;
            setLiveTurns(live.next);
          }
          if (live.backfill) backfillLive.current(event.session, event.turn!);
        }
        const s = shownRef.current;
        // The shown session: an event of a loaded turn joins that turn, and
        // an event that changes the turn list (not yet counted in it) reads
        // the list again. While a session's turns load, its events wait.
        if (eventSession(event, s) === selectedSessionRef.current) streamedRef.current?.push(event);
        if (event.turn) loadingTurnsRef.current.get(`${event.session}/${event.turn}`)?.push(event);
        if (s && event.session === s.session.id && event.turn && s.details[event.turn]) {
          setShown((cur) =>
            cur && cur.session.id === event.session ? { ...cur, details: mergeIntoDetails(cur.details, [event]) } : cur
          );
        }
        // An event that brings a turn's text, or a gap that may have held
        // one: the text read before it is out of date, so it is dropped.
        if (event.turn && TEXT_KINDS.has(event.kind)) dropTexts((key) => key === `${event.session}\n${event.turn}`);
        if (event.kind === 'events.dropped') {
          const gap = Array.isArray(event.sessions) ? (event.sessions as unknown[]) : [];
          dropTexts((key) => event.all_sessions === true || gap.includes(key.split('\n')[0]));
        }
        if (s && changesTurns(event, s.session.id) && !countedIn(s.cursor, event)) {
          refreshTurns.current(s.session.id);
        } else if (s && event.turn && event.session === s.session.id && TEXT_KINDS.has(event.kind) && s.texts[event.turn]) {
          // The list already counts the event, so no list read comes: read
          // the turn's text alone.
          const sid = s.session.id;
          loadTexts(sid, s.session.turnsList.filter((t) => t.id === event.turn), new Set([event.turn])).then((texts) =>
            setShown((cur) => (cur && cur.session.id === sid ? { ...cur, texts: { ...cur.texts, ...texts } } : cur))
          );
        }
        // turn.ended has no session of its own: eventSession reads its job_session.
        const evSession = eventSession(event, s);
        // The shown turn's Context tab re-reads when its data
        // changes (its end among them), so a settled turn is current.
        if (s && evSession === s.session.id && TURN_DATA_KINDS.has(event.kind)) {
          setTurnRev((cur) => bumpTurnRev(cur, event, s.details));
        }
        // A turn's end: its last reply's plan usage is stored by then, so a
        // subscription agent's bar reads it now rather than at the next
        // minute. A turn whose start is not held may be one: read anyway.
        if (event.kind === 'turn.completed' && !event.probe && onSubscription(liveTurnsRef.current, event)) {
          readSubsRef.current?.();
        }

        // A call adds to its row's total now, unless the shown list already
        // counts it (its seq is at or below the list's) or it was seen before.
        // It is kept until a list that counts it arrives.
        if (
          event.kind === 'model.responded' &&
          !countedIn(listCursorRef.current, event) &&
          !costBufferRef.current.some((c) => c.id === event.id)
        ) {
          const c = streamedCost(event);
          if (c) costBufferRef.current.push(c);
          setAllSessions((list) => list && list.map((row) => addStreamedCost(row, event)));
        }
        if (ARCHIVE_KINDS.includes(event.kind)) setArchiveRev((n) => n + 1);
        if (event.kind === ARCHIVED) setArchiveSaid((said) => eventSaid(said, event.session, event.archived === true, listReads.current));
        // A turn's end, while the tab is hidden, counts in the tab title.
        if (event.kind === 'run.ended' && !event.probe) noteAttention();
        if (SUMMARY_KINDS.has(event.kind) || (event.session && !knownSessionsRef.current.has(event.session))) {
          if (event.session) knownSessionsRef.current.add(event.session);
          setListKey((k) => k + 1);
        } else {
          if (event.session && !ARCHIVE_KINDS.includes(event.kind)) setAllSessions((list) => list && list.map((row) => (row.id === event.session ? { ...row, last: event.time } : row)));
          // Fetch the rows again only when the event changes one, at most once
          // per LIST_REFRESH_MS however busy the stream is.
          if (ROW_KINDS.has(event.kind) && !refreshTimer) {
            refreshTimer = setTimeout(() => {
              refreshTimer = null;
              setListKey((k) => k + 1);
            }, LIST_REFRESH_MS);
          }
        }
      },
      // The stream starts from this snapshot: show its list, and read the shown
      // session again so its turns are not older than the stream.
      (snapshot, cursor) => {
        snapshotGen.current++;
        feed.restarted();
        takeList({ sessions: snapshot, store: cursor?.store, seq: cursor?.seq }, 'stream');
        // The stream starts over: the live turns are read again from it.
        liveTurnsRef.current = {};
        setLiveTurns({});
        loadOpenTurns.current(snapshot);
        setReloadKey((k) => k + 1);
      },
      (up) => {
        setStreamUp(up);
        feed.connected(up);
        // Back after a drop (the service restarted, the network went away):
        // the stream resumes from its cursor, and the list and the shown
        // session are read again, as the feed's lists are, so nothing the gap
        // changed is left stale.
        if (!up) streamDropped = true;
        else if (streamDropped) {
          streamDropped = false;
          setListKey((k) => k + 1);
          setReloadKey((k) => k + 1);
          setAgentsChanges((n) => n + 1);
        }
      }
    );
    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      // Let go on purpose: no stream is not a dropped one.
      setStreamUp(undefined);
      unsubscribe();
      feed.connected(false);
    };
  }, [dataSource, streamOn, holdNotes, feed.hear, feed.restarted, feed.connected]);

  // Read the session list. A source that streams hands its first list over
  // with the stream's snapshot, so this only runs for later refreshes there.
  const readSessions = useCallback(
    async (wanted: () => boolean) => {
      const gen = snapshotGen.current;
      const read = ++listReads.current;
      const list: SessionList = dataSource.getSessionList ? await dataSource.getSessionList() : { sessions: await dataSource.getSessions() };
      if (wanted() && gen === snapshotGen.current) takeList(list, read);
    },
    [dataSource]
  );
  useEffect(() => {
    if (dataSource.subscribe && listKey === 0) return;
    let active = true;
    // A failed read keeps the list shown; the next event or reconnect reads
    // again.
    readSessions(() => active).catch((err) => {
      if (!isUnauthorized(err)) console.warn('Reading the sessions again failed:', err);
    });
    return () => {
      active = false;
    };
  }, [dataSource, listKey, readSessions]);
  // While the turns are polled with no stream connected, no event says a
  // session is new: the list is read too, so a turn's session has its title.
  // Not once the tab is hidden: useHiddenTurnWatch counts the turns that end
  // from the list as it was then.
  const pollSessions = useCallback(
    async (wanted: () => boolean) => {
      const seen = () => document.visibilityState !== 'hidden';
      if (seen()) await readSessions(() => wanted() && seen());
    },
    [readSessions]
  );
  // API keys lists no sessions.
  const sessionsPolled = !!dataSource.subscribe && page !== 'keys' && feed.polled;
  useListRead(feed, 'sessions', sessionsPolled ? pollSessions : undefined, SESSIONS_POLL_MS, false);

  // The agent "+ New" in Sessions starts on when none is picked: the saved
  // agent the newest session you started ran on, or the first saved
  // agent while there is no session. A hidden asked child does not set it.
  const usualAgentId = openFirst ? savedAgents?.find((a) => a.id === openFirst.first_agent_id)?.id : savedAgents?.[0]?.id;
  // After any list change, keep the session if it still exists; otherwise
  // take the newest one.
  useEffect(() => {
    // Keep a session chosen by hand even when it is an asked one off the list
    // (opened from its ask's origin link); only fall back to a person session.
    if (selectedSessionId !== null && sessions.some((s) => s.id === selectedSessionId)) return;
    if (selectedSessionId === null) {
      setSelectedSessionId(openFirst?.id ?? null);
      return;
    }
    // The one picked left the list while it opened: what is on screen stays,
    // the draft being left too.
    setDraft((d) => (d?.leaving ? { ...d, leaving: false } : d));
    chooseSession(sessions.some((s) => s.id === shownId) ? shownId : (openFirst?.id ?? null));
  }, [sessions, personSessions, openFirst]);

  // A session the cockpit just started is selected as soon as it is listed.
  // Declared after the two effects above so its choice wins.
  const [awaitedSession, setAwaitedSession] = useState<string | null>(null);
  // The turn the cockpit just started (POST /api/v0/turns names it), selected
  // as soon as it is in the session on screen. A pick of another session or
  // agent drops it.
  const [awaitedTurn, setAwaitedTurn] = useState<AwaitedTurn | null>(null);
  // Takes a number at each pick in the conversation or the panel, and at each
  // click on a card's error: the later click wins over a turn still being read.
  const openGenRef = useRef(0);
  const dropOpening = () => {
    openGenRef.current++;
    setAwaitedTurn((a) => (a?.open ? null : a));
  };
  // The wait whose older page is being read.
  const seekingRef = useRef<AwaitedTurn | null>(null);
  // The error of a turn that was not found in its session, for the session on
  // screen: said there until it is dismissed or another session is picked.
  const [unopened, setUnopened] = useState<string | null>(null);
  // Each start or send takes a number; a pick of another session or agent
  // takes one too. A reply counts only if no later start, send or pick came
  // after it, and, for a send, only while its session is still the one picked:
  // otherwise a slow reply from a session left behind would take the
  // selection from the turn started where the person is now.
  const sendGenRef = useRef(0);
  const nextSend = () => ++sendGenRef.current;
  // from is the session a send was made in; a start has none, and also waits
  // for its new session to be listed. Both waits are set together, or not at
  // all, so a late start reply never pulls the person away.
  const awaitTurn = (gen: number, started: Started, from?: string) => {
    if (gen !== sendGenRef.current) return;
    if (from !== undefined && selectedSessionRef.current !== from) return;
    if (from === undefined) setAwaitedSession(started.session);
    setAwaitedTurn(started.turn ? { session: started.session, turn: started.turn } : null);
  };
  // Opens a session from a link in the conversation: the session asked work
  // ran in, which is off the sessions list. One not read yet opens once its
  // row arrives.
  const openSession = (id: string) => {
    nextSend();
    setAwaitedTurn(null);
    if (!allSessions?.some((x) => x.id === id)) {
      setAwaitedSession(id);
      return;
    }
    setAwaitedSession(null);
    chooseSession(id);
  };
  // Opens the turn a result card is about, on the tab that shows its error
  // whole. The turn is read first: one that cannot be, or whose session is not
  // held, answers false and the person stays where they are.
  const openTurnOf = async (session: string, turn: string, error: string): Promise<boolean> => {
    if (!allSessions?.some((s) => s.id === session)) return false;
    dropOpening();
    const gen = nextSend();
    const pick = openGenRef.current;
    const read = await dataSource.getTurn(session, turn).catch(() => null);
    if (!read) return false;
    // They went elsewhere, or picked another turn, meanwhile.
    if (gen !== sendGenRef.current || pick !== openGenRef.current) return true;
    openSession(session);
    panelTabs.setTurnTab('result');
    setAwaitedTurn({ session, turn, open: { error } });
    return true;
  };
  useEffect(() => {
    if (awaitedSession === null) return;
    const s = allSessions?.find((x) => x.id === awaitedSession);
    if (!s) return;
    chooseSession(s.id);
    setAwaitedSession(null);
  }, [allSessions, awaitedSession]);

  // The New session dialog: closed (null), or open with an agent to preselect.
  const [newSession, setNewSession] = useState<{ agent?: string } | null>(null);
  // The turn panel's chosen tabs.
  const panelTabs = usePanelTabs();
  // The turn panel's Context tab: a turn's context size and parts, and the
  // session's growth.
  const loadTurnContext = useCallback((sessionId: string, turnId: string) => dataSource.getTurnContext!(sessionId, turnId), [dataSource]);
  const loadSessionContext = useCallback((sessionId: string, before?: number) => dataSource.getSessionContext!(sessionId, before), [dataSource]);
  const loadContext = useMemo(
    () => (dataSource.getCallContext ? (t: string, x: string, full: boolean) => dataSource.getCallContext!(t, x, full) : undefined),
    [dataSource]
  );
  const loadTurn = useCallback((sessionId: string, turnId: string) => dataSource.getTurn(sessionId, turnId), [dataSource]);
  const canStart = !!(dataSource.createWorkspace && dataSource.startInWorkspace && dataSource.listAgents);
  // The harnesses the service finds: the agent form reads them.
  // Kept as last read, so New session opens whole; read once before it is asked
  // for. null: they could not be read.
  const [harnessList, setHarnessList] = useState<Harness[] | null | undefined>(undefined);
  const loadHarnesses = useCallback(async () => {
    try {
      const list = await dataSource.getHarnesses!();
      setHarnessList(list);
      return list;
    } catch (err) {
      setHarnessList((l) => l ?? null);
      throw err;
    }
  }, [dataSource]);
  useEffect(() => {
    if (canStart && dataSource.getHarnesses && page === 'cockpit' && harnessList === undefined) loadHarnesses().catch(() => undefined);
  }, [canStart, dataSource, page, harnessList, loadHarnesses]);
  const loadModels = useCallback(
    (h: string, a: string, refresh?: boolean) => dataSource.getModels!(h, a, refresh),
    [dataSource],
  );
  const loadSaved = useCallback(async () => {
    const list = await dataSource.listAgents!();
    setSavedAgents(list);
    rememberAgentNames(list, namesSeen.current);
    setAgentsFailed(false);
    return list;
  }, [dataSource]);
  // The agent packages a new agent is made from (PackagePicker).
  const loadPackages = useCallback(() => dataSource.listAgentPackages!(), [dataSource]);
  const readPackage = useCallback((name: string) => dataSource.getAgentPackage!(name), [dataSource]);
  const canKeepAgents = !!(dataSource.listAgents && dataSource.getHarnesses && dataSource.createAgent);
  const noAgentYet = canStart && canKeepAgents && savedAgents?.length === 0;
  
  const loadRunners = useMemo(
    () =>
      dataSource.readRunners
        ? () => dataSource.readRunners!()
        : dataSource.listRunners
          ? () => dataSource.listRunners!()
          : undefined,
    [dataSource]
  );
  // The runners, with the machines that wait to join.
  const watchHomes = page === 'agents' && savedAgents?.some((a) => loginOfAgent(a) === 'home');
  const runners = useRunners(loadRunners, feed, page === 'machines', watchHomes);
  const nameOfMachine = useCallback((id: string) => machineName(id, runners.runners), [runners.runners]);
  // Not before the list is read, or failed to be: a map with one machine names none.
  const severalMachines = (runners.runners !== undefined || runners.error !== null) && manyMachines(runners.runners, tree.machines);
  const firstStep =
    canStart && allSessions
      ? nextStep(savedAgents, dataSource.listSecrets ? secrets : null, allSessions.length, runners.runners)
      : null;
  // The folders the runners own, by reference: a turn built from a snapshot
  // on another machine names its folder by reference, and this gives its
  // name. Read again when the list of sessions grows (a new folder), and
  // when New session opens, which offers them.
  // While that is open, also when a machine comes online with folders of its own.
  const sessionCount = sessions.length;
  const picking = newSession !== null;
  const online = picking && runners.runners ? runners.runners.flatMap((m) => (m.online ? [m.id] : [])).sort().join(' ') : '';
  const foldersFor = `${sessionCount} ${picking} ${online}`;
  // list: null until a read gave one. of: what the last read that ended was for.
  const [foldersRead, setFolders] = useState<{ list: FolderInfo[] | null; of?: string }>({ list: null });
  const folders = foldersRead.list ?? NO_FOLDERS;
  const foldersReading = !!dataSource.listFolders && foldersRead.of !== foldersFor;
  useEffect(() => {
    if (!dataSource.listFolders) return;
    let active = true;
    dataSource.listFolders().then(
      (list) => active && setFolders({ list, of: foldersFor }),
      () => active && setFolders((cur) => ({ ...cur, of: foldersFor }))
    );
    return () => {
      active = false;
    };
  }, [dataSource, foldersFor]);
  const pathOfFolder = useMemo(() => (picking ? folderPaths(allSessions ?? [], folders) : undefined), [picking, allSessions, folders]);
  // The keys, for the name of the one each machine joined with.
  const [joinedKeys, setJoinedKeys] = useState<ApiKey[]>([]);
  const joinedWith = page === 'machines' ? [...new Set(runners.runners?.flatMap((r) => r.key_id ?? []))].sort().join(' ') : '';
  useEffect(() => {
    if (!joinedWith || !dataSource.listApiKeys) return;
    let active = true;
    dataSource.listApiKeys().then(
      (list) => active && setJoinedKeys(list),
      () => undefined // Its id stands there.
    );
    return () => {
      active = false;
    };
  }, [dataSource, joinedWith]);
  // Each machine and which report of it is read. An agent says where it cannot run by
  // these reports, so the agents are read again when one changes: a tool installed.
  const machineReports = runners.runners?.map((r) => `${r.id} ${r.generation ?? ''}`).sort().join('\n');
  const machineHomes = page === 'machines' && !!runners.runners?.some((r) => r.logins?.length);
  useEffect(() => {
    // API keys names each agent's key by its agent, Models who uses a key, and
    // Automations whose key one belongs to. Machines needs the names only
    // when a report lists agent homes.
    if (!dataSource.listAgents || agentsDialog !== null) return;
    if (!machineHomes && page !== 'cockpit' && page !== 'agents' && page !== 'map' && page !== 'keys' && page !== 'models' && page !== 'automations') return;
    let active = true;
    dataSource.listAgents().then(
      (list) => {
        if (!active) return;
        setSavedAgents(list);
        rememberAgentNames(list, namesSeen.current);
        setAgentsRead(agentsChanges);
        setAgentsFailed(false);
      },
      () => active && setAgentsFailed(true)
    );
    return () => {
      active = false;
    };
  }, [dataSource, agentsDialog, agentsKey, page, agentsChanges, machineHomes, machineReports]);
  // Read with the agents, so the secrets (each agent's key-set) are read at
  // the same moment; when an agent's form opens, also on Packages; and after a key
  // typed in it was saved or refused, so no older read undoes it.
  useEffect(() => {
    if (!dataSource.listSecrets || (page !== 'cockpit' && page !== 'agents' && page !== 'map' && page !== 'packages')) return;
    let active = true;
    dataSource.listSecrets().then(
      (list) => active && setSecrets(list),
      () => active && setSecretsFailed(true)
    );
    return () => {
      active = false;
    };
  }, [dataSource, agentsDialog, agentsKey, page, agentsChanges, secretsReads]);
  // The subscriptions, read with the agents; then when a subscription
  // agent's turn ends (the stream calls readSubsRef), for how much of its
  // plan is left, and once a minute in case no turn tells.
  useEffect(() => {
    if (!dataSource.listSubscriptions || agentsDialog !== null || (page !== 'cockpit' && page !== 'agents' && page !== 'map')) return;
    let active = true;
    const read = () =>
      dataSource.listSubscriptions!().then(
        (list) => active && setSubs(list),
        () => undefined
      );
    read();
    readSubsRef.current = read;
    const timer = setInterval(read, SUBSCRIPTIONS_EVERY);
    return () => {
      active = false;
      readSubsRef.current = undefined;
      clearInterval(timer);
    };
  }, [dataSource, agentsDialog, agentsKey, page, agentsChanges]);
  // Removes a saved agent from its row, then lists the agents again. A
  // refusal throws the API's words for the row to show.
  // The runners, for the list at the foot of the Agents column.
  // The apps the source serves, for the Apps page. Absent when the source has
  // no tool routes.
  const appsApi = useMemo<AppsApi | undefined>(() => {
    const d = dataSource;
    if (!d.listApps || !d.getApp || !d.addApp) return undefined;
    return {
      listApps: () => d.listApps!(),
      getApp: (name) => d.getApp!(name),
      addApp: (def) => d.addApp!(def),
      listPackages: d.listPackages && (() => d.listPackages!()),
    };
  }, [dataSource]);
  // The model keys and the integrations' tokens, when the source keeps them.
  const secretsApi = useMemo<SecretsApi | undefined>(() => {
    const d = dataSource;
    if (!d.listSecrets || !d.putSecret || !d.removeSecret) return undefined;
    return {
      list: () => d.listSecrets!(),
      put: (n, v, version) => d.putSecret!(n, v, version),
      remove: (n, version) => d.removeSecret!(n, version),
    };
  }, [dataSource]);
  const keysApi = useMemo<ApiKeysApi | undefined>(() => {
    const d = dataSource;
    if (!d.listApiKeys || !d.ownApiKey || !d.createApiKey || !d.updateApiKey || !d.apiKeyMade || !d.listKeySignIns || !d.endKeySignIn) return undefined;
    return {
      list: () => d.listApiKeys!(),
      me: () => d.ownApiKey!(),
      create: (req) => d.createApiKey!(req),
      update: (id, version, policy) => d.updateApiKey!(id, version, policy),
      made: (id) => d.apiKeyMade!(id),
      signIns: (id) => d.listKeySignIns!(id),
      endSignIn: (id, signIn) => d.endKeySignIn!(id, signIn),
      costs: d.listCosts && ((by, from) => d.listCosts!(by, from)),
    };
  }, [dataSource]);
  // The foot nav: the pages this source has.
  const has = (p: Page) => p === 'cockpit' || ownPageShown(p, dataSource);
  const go = (p: Page, hash = '') => (has(p) ? () => goPage(p, hash) : undefined);
  const nav: Nav = {
    cockpit: go('cockpit'),
    agents: go('agents'),
    automations: go('automations'),
    apps: go('apps'),
    machines: go('machines'),
    keys: go('keys'),
    models: go('models'),
    integrations: go('integrations'),
    tokens: go('tokens'),
    packages: go('packages'),
    'packages#automations': has('automations') ? go('packages', '#automations') : undefined,
    'packages#tools': has('apps') ? go('packages', '#tools') : undefined,
    'packages#integrations': go('packages', '#integrations'),
  };
  // An agent on a plan opens Machines, where each machine's login is; one on
  // a key opens Models.
  const signInPage = (a: SavedAgent) => (a.access === 'subscription' ? nav.machines : nav.models);
  const openSignIn = nav.machines || nav.models ? (a: SavedAgent) => signInPage(a)?.() : undefined;

  // The status of the session's agent, beside its name.
  const agentStatus = (a: SavedAgent) => <AgentStatus agent={a} signIn={signInOf(a, secrets, runners.runners)} onOpen={openSignIn && (() => openSignIn(a))} />;
  const runnerActions = useMemo(() => {
    const d = dataSource;
    if (!d.approveMachine || !d.refuseMachine || !d.removeRunner) return undefined;
    return {
      approve: (id: string, code: string) => d.approveMachine!(id, code),
      refuse: (id: string) => d.refuseMachine!(id),
      remove: (id: string) => d.removeRunner!(id),
    };
  }, [dataSource]);
  // Which build the service is, read once: it is fixed for the life of the
  // process. A source without the route, or a read that fails, shows none.
  const [version, setVersion] = useState<VersionInfo | null>(null);
  useEffect(() => {
    if (!dataSource.getVersion) return;
    let live = true;
    dataSource.getVersion().then(
      (v) => live && setVersion(v),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [dataSource]);
  const removeAgent = async (id: string) => {
    await dataSource.removeAgent!(id);
    setSavedAgent((s) => (s?.id === id ? null : s));
    setAgentsKey((k) => k + 1);
  };
  // A draft's first message: the session and its first turn. The one place
  // that picks the call (data/sessionStart.ts): with no workspace, the service
  // finds the folder's and checks the folder now; else the session goes in the
  // workspace made when the dialog started, whose folder was checked then.
  const launchDraft = async (workspace: string | undefined, req: RunRequest, title: string | undefined, gen: number): Promise<Started> => {
    const started = workspace
      ? await dataSource.startInWorkspace!(workspace, { ...req, title })
      : await dataSource.startSession!({ ...req, title });
    refreshQueue?.();
    awaitTurn(gen, started);
    return started;
  };
  // A new session is a draft here: an empty conversation with the agent,
  // folder and name, where the first message is sent like every other (a "!"
  // line included). A session in AgentBus starts with its first turn, so the
  // draft becomes one when that message is sent. Where its workspace is made up
  // front (data/sessionStart.ts), the folder is checked then; otherwise the
  // service checks it with the session.
  // A new session's first message left by a sign-in that ended opens it again.
  const [draft, setDraft] = useState<Draft | null>(() => {
    const setup = restored?.find((u) => u.setup)?.setup;
    return setup ? draftOf(1, setup) : null;
  });
  // The person picked a session: the draft stays until that one is drawn.
  const leaveDraft = (to: string) => {
    setOpens((n) => n + 1);
    setDraft((d) => (d && to !== shownId ? { ...d, leaving: true } : null));
  };
  const draftSeq = useRef(draft?.id ?? 0);
  // Every draft made, by its draftKey: one left while its message was still
  // being sent is needed to say what the message was for.
  const draftsMade = useRef(new Map<string, Draft>(draft ? [[draftKey(draft.id), draft]] : []));
  useEffect(() => {
    if (draft && page === 'cockpit') columns.forward('convo');
    // Only for a draft put back as the app opens.
  }, []);
  const startRun = async (req: SessionSetup, title?: string) => {
    // Make the workspace now, while the form is still open. That is where the
    // runner checks the folder, so a bad one is refused here: the error
    // throws out to the dialog, which stays open with everything kept, and no
    // draft -- and no session -- is ever made from a folder that cannot be
    // used. A listed folder goes by its reference; a typed path goes with the
    // machine picked, whose runner checks it.
    const workspace = !!dataSource.startSession && startsWithoutWorkspace(savedAgents?.find((a) => a.id === req.agent), req) ? undefined : await dataSource.createWorkspace!(req);
    // Only now that the workspace exists do we make this the newest send and
    // open the draft. Bumping after the refusal above would have stranded any
    // other draft's in-flight turn (it reads the generation to auto-select).
    nextSend();
    setAwaitedTurn(null);
    setAwaitedSession(null);
    setPanelOpen(false);
    const made: Draft = { id: ++draftSeq.current, uid: messageKey(), req, title, workspace };
    draftsMade.current.set(draftKey(made.id), made);
    setDraft(made);
    setNewSession(null);
    columns.forward('convo');
  };
  // The draft's first message, once sent. A message sent after it goes to
  // the session that one opens, never to a second new session.
  const draftRun = useRef<{ id: number; started: Promise<Started> } | null>(null);
  const sendInDraft = async (d: Draft, prompt: string, agent: string | undefined, key: string): Promise<Started> => {
    const gen = nextSend();
    const id = d.id;
    const first = draftRun.current?.id === id ? draftRun.current.started : null;
    if (first && dataSource.sendMessage) {
      const { session } = await first;
      const next = await dataSource.sendMessage(session, { prompt, agent, idempotency_key: key });
      refreshQueue?.();
      return next;
    }
    // The session gets the agent the chat was started with, even when its
    // first message is a "!" line that runs on shell.
    const run = launchDraft(
      d.workspace,
      { ...d.req, agent: agent ?? d.req.agent, sessionAgent: d.req.agent, prompt, idempotency_key: key },
      d.title,
      gen
    );
    draftRun.current = { id, started: run };
    let started: Started;
    try {
      started = await run;
    } catch (err) {
      // Refused (e.g. the agent cannot start, or, where the service makes the
      // workspace, the folder). The message stays as a failed
      // card the person can edit and send again, the agent picked right
      // there.
      if (draftRun.current?.started === run) draftRun.current = null;
      throw err;
    }
    onOpened?.(d.uid, started.session);
    // The session reads the draft's messages from here on, so the first one,
    // queued, carries over when the session replaces the draft.
    setPendingAlias((m) => ({ ...m, [started.session]: draftKey(id) }));
    // The draft stays on screen, with its message, until its session is shown.
    setDraft((cur) => (cur && cur.id === id ? { ...cur, session: started.session } : cur));
    return started;
  };
  // Says how a send ended, to whoever holds its text.
  const settle = async <T,>(key: string, run: Promise<T>): Promise<T> => {
    try {
      const done = await run;
      onSettled?.(key);
      return done;
    } catch (err) {
      onSettled?.(key, err);
      throw err;
    }
  };
  const sendDraft = draft ? (prompt: string, agent: string | undefined, key: string) => settle(key, sendInDraft(draft, prompt, agent, key)) : undefined;
  // The draft's session is on screen: the draft is done.
  useEffect(() => {
    if (draft?.session && shown?.session.id === draft.session) setDraft(null);
  }, [draft, shown]);

  // Everything the conversation and the panel show comes from the session on
  // screen.
  const shownRow = shownId === null ? undefined : allSessions?.find((s) => s.id === shownId);
  // Each session's "!" commands from before AgentBus 0.5, oldest first, read
  // when the session is shown. 0.5 writes none: a "!" message goes to the
  // agent like any other. So they are asked for only for a session that
  // started before this control first ran 0.5, when its settings database
  // was made (GET /api/v0/settings, created). A source without that route,
  // or a read of it that fails, asks for every session, as before.
  const [settingsMade, setSettingsMade] = useState<{ at?: string } | null>(dataSource.getSettings ? null : {});
  useEffect(() => {
    if (!dataSource.getSettings) return;
    let active = true;
    dataSource.getSettings().then(
      (got) => active && setSettingsMade({ at: got.created }),
      () => active && setSettingsMade({})
    );
    return () => {
      active = false;
    };
  }, [dataSource]);
  const selectedStarted = selectedSessionId === null ? undefined : allSessions?.find((s) => s.id === selectedSessionId)?.started;
  const mayHoldCommands =
    settingsMade !== null && !(settingsMade.at && selectedStarted && Date.parse(selectedStarted) >= Date.parse(settingsMade.at));
  const [commandsBySession, setCommandsBySession] = useState<Record<string, ShellRun[]>>({});
  useEffect(() => {
    if (selectedSessionId === null || !dataSource.getCommands || !mayHoldCommands) return;
    let active = true;
    const id = selectedSessionId;
    dataSource
      .getCommands(id)
      .then((runs) => {
        if (!active) return;
        setCommandsBySession((m) => ({ ...m, [id]: runs.reduce((list, r) => addRun(list, r), m[id] ?? []) }));
      })
      .catch((err) => {
        console.warn(`Reading the commands of ${id} failed:`, err);
        if (active) setCommandsBySession((m) => ({ ...m, [id]: m[id] ?? [] }));
      });
    return () => {
      active = false;
    };
  }, [dataSource, selectedSessionId, reloadKey, mayHoldCommands]);
  // The messages sent from each session that are not turns yet, kept here so
  // they outlive a switch to another session and back.
  const [pendingBySession, setPendingBySession] = useState<Record<string, Pending[]>>({});
  // A session started from a draft keeps the draft's messages: its pending
  // list is the draft's (draftKey), so the first message, still queued, does
  // not leave the screen when the session replaces the draft.
  const [pendingAlias, setPendingAlias] = useState<Record<string, string>>({});
  const pendingKey = (session: string) => pendingAlias[session] ?? session;
  // What the person had typed in each session's box, so a switch to another
  // session and back shows it again. Read once, when the session is shown.
  const [boxes] = useState(() => {
    const m = new Map<string, string>();
    for (const u of restored ?? []) m.set(u.session ?? draftKey(1), u.text);
    return m;
  });
  // Which of them was sent before, to go again under its own key.
  const [again] = useState(() => new Map((restored ?? []).flatMap((u) => (u.sent ? [[u.session ?? draftKey(1), againOf(u)] as const] : []))));
  const onDraftChange = useCallback((id: string, text: string) => {
    if (text === '') boxes.delete(id);
    else boxes.set(id, text);
  }, [boxes]);
  // What the service has not accepted, as the screen last showed it: each
  // message being sent or refused, then what is in each box. A message is done
  // only once the service answers with its turn.
  if (unsent)
    unsent.current = () => {
      const says = (id: string | undefined, k: string, text: string, was?: UnsentText['sent']): UnsentText => {
        // With no key to keep, the text is a message of its own from here on.
        const own = { id: id ?? messageKey(), text, ...(id && was ? { sent: was } : {}) };
        const made = draft && draftKey(draft.id) === k ? draft : draftsMade.current.get(k);
        const session = made ? (made.session ?? Object.keys(pendingAlias).find((s) => pendingAlias[s] === k)) : k;
        if (made && !session) return { ...own, title: 'a new session', setup: { draft: made.uid, req: made.req, title: made.title, workspace: made.workspace } };
        return { ...own, session, title: titleOf(session!) || made?.title || session! };
      };
      const sends = Object.entries(pendingBySession).flatMap(([k, list]) =>
        list.filter((p) => p.state === 'sending' || (p.state === 'failed' && !p.turn)).map((p) => says(p.failure?.sameKey === false ? undefined : p.key, k, p.prompt, { agent: p.agent, maybe: p.failure?.maybe ?? true }))
      );
      // A new session left before its first message was sent is given up.
      const typed = [...boxes].filter(([k, text]) => text.trim() !== '' && (!draftsMade.current.has(k) || (draft && draftKey(draft.id) === k)));
      return [
        ...sends,
        ...typed.map(([k, text]) => {
          const was = again.get(k);
          return was?.prompt === text ? says(was.key, k, text, { agent: was.agent, maybe: was.maybe }) : says(undefined, k, text);
        }),
      ];
    };
  // Text for the box of a session that has left the screen since: after what
  // is typed there. A session started from a draft may be named by the draft.
  const addToBox = useRef<(id: string, text: string) => void>(() => {});
  addToBox.current = (id, text) => {
    const k = Object.keys(pendingAlias).find((x) => pendingAlias[x] === id) ?? id;
    const all = boxes.get(k)?.trim() ? `${boxes.get(k)}\n${text}` : text;
    boxes.set(k, all);
    // Its box, if it is on screen again, takes it from here.
    setPrefill({ session: k, text: all });
  };
  const textBack = useCallback((id: string, text: string) => addToBox.current(id, text), []);
  const shownSessionId = shownId;
  const onPending = useCallback(
    (update: PendingUpdate) => {
      if (!shownSessionId) return;
      const k = pendingAlias[shownSessionId] ?? shownSessionId;
      setPendingBySession((m) => ({ ...m, [k]: update(m[k] ?? []) }));
    },
    [shownSessionId, pendingAlias]
  );
  // Finds a session in the list already held, for the header's breadcrumb
  // (data/breadcrumb.ts): a new function only when the list changes.
  const sessionOf = useCallback((id: string) => sessions.find((x) => x.id === id), [sessions]);
  // Reads where a steered message stands (data/steer.ts); the same function
  // across renders, so its poll is not restarted.
  const getMessage = useMemo(
    () => (dataSource.getMessage ? (session: string, message: string) => dataSource.getMessage!(session, message) : undefined),
    [dataSource]
  );
  // Reads a queued message's turn; the same function across renders, so the
  // poll that uses it is not restarted by every turn-list refresh.
  const queuedTurn = useMemo(
    () => (dataSource.queuedTurn ? (session: string, turn: string) => dataSource.queuedTurn!(session, turn) : undefined),
    [dataSource]
  );
  // A message is always POST /api/v0/turns, which queues it behind the
  // session's running turn: it never waits for that turn to end. key matches
  // the queued message to the turn that runs it.
  const sendMessage = dataSource.sendMessage
    ? async (prompt: string, agent: string | undefined, key: string): Promise<Started | undefined> => {
        if (shownId === null) return undefined;
        const gen = nextSend();
        const from = shownId;
        const started = await settle(key, dataSource.sendMessage!(from, { prompt, agent, idempotency_key: key }));
        refreshQueue?.();
        awaitTurn(gen, started, from);
        return started;
      }
    : undefined;

  // A new name for a session: PATCH /api/v0/sessions/<id>. The row shows it
  // at once, and the list is read again. A refusal rejects with the API's
  // words, for the row or the header to show.
  const renameSession = dataSource.renameSession
    ? async (id: string, title: string) => {
        await dataSource.renameSession!(id, title);
        const t = title.trim();
        setAllSessions((list) => list && list.map((row) => (row.id === id ? { ...row, title: t } : row)));
        setListKey((k) => k + 1);
      }
    : undefined;

  // PATCH archived: true|false. The row hides or shows at once
  // (archiveSaid) and the list is read again. An archive takes the open
  // sessions below too; bringing one back brings back that one.
  const archiveSession = dataSource.archiveSession
    ? async (id: string, on: boolean) => {
        const click: ArchiveSaid = { key: Symbol(), sessions: on ? [id, ...goesWith(saved, id)] : [id], archived: on };
        setArchiveSaid((said) => [...said, click]);
        try {
          await dataSource.archiveSession!(id, on);
          const settled = listReads.current;
          setArchiveSaid((said) => said.map((s) => (s.key === click.key ? { ...s, settled } : s)));
          setListKey((k) => k + 1);
        } catch (err) {
          setArchiveSaid((said) => said.filter((s) => s.key !== click.key));
          throw err;
        }
      }
    : undefined;
  const shownGoesWith = useMemo(() => (shownId === null ? undefined : goesWith(saved, shownId)), [saved, shownId]);
  // Every event of the session, saved as one .jsonl file.
  const exportSession = dataSource.getSessionEvents
    ? async (id: string, opts?: SessionEventsOptions) => {
        const events = await dataSource.getSessionEvents!(id, opts);
        const title = allSessionsRef.current?.find((s) => s.id === id)?.title ?? id;
        saveRecord(recordFileName(title, id), events);
      }
    : undefined;

  // The turns the person asked to stop, by id, from the click until the turn
  // list says the turn is no longer running. Kept here rather than in the
  // conversation, so it holds across a switch to another session and back.
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set());
  // The same set, read by a click before the next render, so two quick clicks
  // send one stop.
  const stoppingRef = useRef(stopping);
  stoppingRef.current = stopping;
  const dropStopping = (turnId: string) =>
    setStopping((cur) => {
      if (!cur.has(turnId)) return cur;
      const next = new Set(cur);
      next.delete(turnId);
      return next;
    });
  // POST /api/v0/turns/<id>/stop. The turn's end arrives through the stream
  // (its run.ended reads the turn list again). A 409 means it had ended
  // already: read the list again now. Any other refusal rejects with the
  // API's words, for the conversation to show.
  // Cancel (or Edit) a message still queued: stop its turn before it starts.
  const cancelQueued = dataSource.stopTurn
    ? async (turn: string) => {
        const r = await dataSource.stopTurn!(turn);
        refreshQueue?.();
        return r;
      }
    : undefined;
  const stopTurn = dataSource.stopTurn
    ? async (turn: Turn) => {
        if (stoppingRef.current.has(turn.id)) return;
        stoppingRef.current = new Set(stoppingRef.current).add(turn.id);
        setStopping((cur) => new Set(cur).add(turn.id));
        try {
          const r = await dataSource.stopTurn!(turn.id);
          if (r === 'not-running') {
            dropStopping(turn.id);
            refreshTurns.current(turn.sessionId);
          }
        } catch (err) {
          dropStopping(turn.id);
          throw err;
        }
      }
    : undefined;

  // Read the selected session's turns when the selection changes, or on a
  // reload, with the events of the turn that will be selected, so the
  // session, its turns and the open turn change on screen together.
  // Why the selected session could not be read, in the API's words.
  const [openError, setOpenError] = useState<string | null>(null);
  // Each click that opens a session, or reads it again, is one open.
  const [opens, setOpens] = useState(0);
  // The last open that SLOW_OPEN_MS have passed for: nothing but the turns and
  // their text holds its session back any more.
  const [lateOpen, setLateOpen] = useState(-1);
  const late = lateOpen === opens;
  const leavingDraft = !!draft?.leaving;
  useEffect(() => {
    if (selectedSessionId === null) return;
    const timer = setTimeout(() => setLateOpen(opens), SLOW_OPEN_MS);
    return () => clearTimeout(timer);
  }, [selectedSessionId, opens]);
  useEffect(() => {
    setOpenError(null);
    if (selectedSessionId === null) {
      putOnScreen.current(null);
      return;
    }
    let active = true;
    let textLimit: ReturnType<typeof setTimeout> | undefined;
    const sessionId = selectedSessionId;
    const streamed: CockpitEvent[] = [];
    streamedRef.current = streamed;
    (async () => {
      const { list, notes } = await listTurns.current(sessionId);
      if (!active) return;
      const sameSession = shownRef.current?.session.id === sessionId;
      const prev = selectedTurnRef.current;
      const held = sameSession && prev ? list.turns.find((t) => t.id === prev) : undefined;
      const pick = held ?? list.turns[0] ?? null;
      // The turn at work of an open session shows its live line, from its
      // events so far.
      const isOpen = !!dataSource.subscribe && allSessionsRef.current?.find((s) => s.id === sessionId)?.open;
      const atWork = isOpen ? list.turns.find((t) => turnAtWork(t.state)) : undefined;
      const liveHeld = !!atWork && liveTurnsRef.current[sessionId]?.turn === atWork.id && !liveReads.current.has(`${sessionId}/${atWork.id}`);
      // What the turns were given while they worked is waited for as the rest
      // of the session's own is (ownRead).
      notes.then(() => active && setNotesTold(sessionId));
      // Each shown turn's text comes from the single turn. All of it is read
      // before the turns go on screen, so they show whole; but a session not
      // on screen waits TEXT_WAIT_MS at most. A text that comes later joins the
      // turns drawn; the events of the turn picked are then read by its own
      // effect.
      const texts: Record<string, TurnText> = {};
      const details: Record<string, TurnDetail> = {};
      let drawn = false;
      const reads = Promise.all([
        loadTexts(sessionId, list.turns, undefined, (id, text) => {
          texts[id] = text;
          if (drawn) setShown((cur) => (cur?.session.id === sessionId ? { ...cur, texts: { [id]: text, ...cur.texts } } : cur));
        }),
        pick &&
          dataSource.getTurn(sessionId, pick.id).then(
            (d) => void (details[pick.id] ??= d ?? turnDetail([])),
            (err) => {
              if (sameSession) throw err;
              console.warn(`Reading turn ${pick.id} failed:`, err);
            }
          ),
        atWork && !liveHeld ? backfillLive.current(sessionId, atWork.id) : undefined,
      ]);
      await (sameSession ? reads : Promise.race([reads, new Promise((done) => (textLimit = setTimeout(done, TEXT_WAIT_MS)))]));
      clearTimeout(textLimit);
      if (!active) return;
      drawn = true;
      const row = allSessionsRef.current?.find((s) => s.id === sessionId) ?? emptyRow(sessionId);
      setNext({
        shown: { session: { ...row, turnsList: list.turns }, cursor: { store: list.store, seq: list.seq }, details: { ...details }, texts, older: !!list.older },
        turn: pick?.id ?? null,
        streamed,
      });
    })().catch((err) => {
      if (!active) return;
      console.warn(`Reading session ${sessionId} failed:`, err);
      if (isUnauthorized(err)) return;
      // The reason takes the place of the session on screen.
      setOpenError((err as Error).message);
      if (shownRef.current?.session.id !== sessionId) putOnScreen.current(null, true);
    });
    return () => {
      active = false;
      clearTimeout(textLimit);
    };
  }, [dataSource, selectedSessionId, reloadKey]);

  // The turns on screen, each with its text and its events when they are
  // loaded. A turn whose row, text and events are the objects it was built
  // from last time is the same object as last time: a stream event changes
  // one turn's events, so only that turn renders again, however long the
  // session is.
  const builtTurns = useRef(new Map<string, { row: Turn; text?: TurnText; detail?: TurnDetail; turn: Turn }>());
  const turns = useMemo(() => {
    if (!shown) return [];
    const was = builtTurns.current;
    const now = new Map<string, { row: Turn; text?: TurnText; detail?: TurnDetail; turn: Turn }>();
    const out = shown.session.turnsList.map((t) => {
      const text = shown.texts[t.id];
      const detail = shown.details[t.id];
      const hit = was.get(t.id);
      if (hit && hit.row === t && hit.text === text && hit.detail === detail) {
        now.set(t.id, hit);
        return hit.turn;
      }
      // The turn's text comes from the single turn (texts); when a turn's
      // detail is loaded its own text is the fallback, so a failed text
      // fetch does not leave the prompt empty.
      const row = {
        ...t,
        prompt: text?.prompt ?? detail?.prompt ?? t.prompt,
        reply: text?.reply ?? detail?.agentResponse ?? t.reply,
        // Every answer: from the single turn when it has them (no need to
        // open the turn), else from the loaded events.
        answers: text?.replies ?? detail?.answers ?? t.answers,
        // A "!" line's output: text too, so from the single turn.
        output: text?.output ?? t.output,
        // The reply is complete when it comes from the loaded texts or the
        // turn's detail; otherwise the row holds the reply, and the row's
        // own flag knows whether it is a short preview or the whole reply.
        replyTruncated: (text?.reply ?? detail?.agentResponse) ? false : (t.replyTruncated ?? false),
      };
      const turn = detail ? { ...row, detail } : row;
      now.set(t.id, { row: t, text, detail, turn });
      return turn;
    });
    builtTurns.current = now;
    return out;
  }, [shown]);
  const selectedTurn = turns.find((t) => t.id === selectedTurnId) ?? null;
  // Reads the next older page of the session on screen; one function per
  // session, so the conversation's turns do not render again for it.
  const loadOlderShown = useCallback(() => (shownId ? loadOlderTurns(shownId) : Promise.resolve()), [shownId, loadOlderTurns]);


  // A stop is over once the shown turn list says its turn is not running.
  useEffect(() => {
    if (!shown || stopping.size === 0) return;
    for (const t of shown.session.turnsList) if (stopping.has(t.id) && !turnAtWork(t.state)) dropStopping(t.id);
  }, [shown, stopping]);
  // The archive note at the end of an archived session, read for the one picked.
  const selectedRow = selectedSessionId === null ? undefined : allSessions?.find((s) => s.id === selectedSessionId);
  const selectedArchived = !!selectedRow && !!withSaid([selectedRow], settledSaid)[0].archived;
  const archive = useArchive(dataSource, selectedArchived ? selectedSessionId : null, shownId === selectedSessionId ? null : shownId, `${archiveRev}/${reloadKey}`);
  const archiveRead = archive(selectedSessionId);
  // Whether all that draws the picked session whole is read: what the page
  // reads once, for the first one drawn (the agents and their sign-in, the
  // queue, what the service can do), and what is the session's own. A read
  // that failed counts as read. It is waited for until the limit (late), never
  // longer.
  const pageRead =
    (!dataSource.listAgents || savedAgents !== undefined || agentsFailed) &&
    (!dataSource.listSecrets || secrets !== undefined || secretsFailed) &&
    (runners.runners !== undefined || runners.error !== null) &&
    (!queueView || !!queueView.read) &&
    (!dataSource.getCommands || settingsMade !== null);
  const ownRead =
    queuedTold &&
    (!dataSource.getNotes || notesTold === selectedSessionId) &&
    (!selectedArchived || !dataSource.getArchiveEvents || archiveRead.facts !== undefined || archiveRead.error !== undefined) &&
    (!dataSource.getCommands || !mayHoldCommands || commandsBySession[selectedSessionId ?? ''] !== undefined);
  // One on screen already is only brought up to date, and one started from a
  // draft takes the draft's place.
  const canDraw = selectedSessionId !== null && (late || shownId === selectedSessionId || pendingAlias[selectedSessionId] !== undefined || ((drawnOnce.current || pageRead) && ownRead));
  useLayoutEffect(() => {
    if (selectedSessionId === null) return;
    if (!next) {
      // A slow read: what was on screen gives way to the loading line.
      if (late && shownId !== selectedSessionId && (shownId !== null || leavingDraft)) putOnScreen.current(null);
      return;
    }
    if (!canDraw || next.shown.session.id !== selectedSessionId) return;
    setNext(null);
    // Events streamed since the read began join their turn; one that changed
    // the list after its cursor reads the list again.
    const { streamed } = next;
    if (streamedRef.current === streamed) streamedRef.current = null;
    const { session, cursor, details } = next.shown;
    // A reload of the same session keeps the turn objects that did not
    // change, so it renders only the turns that did, the turn picked
    // meanwhile, and the events read of turns that had ended.
    const same = shown?.session.id === selectedSessionId ? shown : null;
    const ended = same?.session.turnsList.filter((t) => turnOver(t.state) && same.details[t.id]).map((t) => [t.id, same.details[t.id]]);
    putOnScreen.current({
      ...next,
      shown: {
        ...next.shown,
        session: { ...session, turnsList: keepRows(same?.session.turnsList ?? [], session.turnsList) },
        details: { ...Object.fromEntries(ended ?? []), ...mergeIntoDetails(details, streamed.filter((e) => e.session === selectedSessionId)) },
      },
      turn: same && session.turnsList.some((t) => t.id === selectedTurnId) ? selectedTurnId : next.turn,
    });
    if (streamed.some((e) => changesTurns(e, selectedSessionId) && !countedIn(cursor, e))) refreshTurns.current(selectedSessionId);
  }, [next, canDraw, late, selectedSessionId, shownId, leavingDraft]);
  // The session as the screens see it: its latest row and its turns.
  const sessionView: SessionDetail | null = shown
    ? {
        ...withSaid<SessionSummary>([shownRow ?? shown.session], settledSaid)[0],
        turnsList: turns,
      }
    : null;

  // The shown session's own agent. A harness's name (a command's, an old default
  // agent's) is no saved agent.
  const own = sessionAgent(sessionView ?? undefined);

  // A text for the message box: the conversation takes it once, then it is
  // cleared.
  const [prefill, setPrefill] = useState<{ session: string; text: string } | null>(null);
  // Puts an offered text back in its box: its session's, or its new session,
  // opened again. Only in an empty box, so two texts never become one.
  const [offerSays, setOfferSays] = useState<string | null>(null);
  const putBack = (u: UnsentText) => {
    const k = u.session ?? (draft && !draft.session && draft.uid === u.setup?.draft ? draftKey(draft.id) : draftKey(draftSeq.current + 1));
    if ([k, draft && draftKey(draft.id)].some((b) => b && boxes.get(b)?.trim())) {
      setOfferSays('Send or clear the text in the box first.');
      return;
    }
    setOfferSays(null);
    onLetGo?.(u);
    if (u.sent) again.set(k, againOf(u));
    boxes.set(k, u.text);
    // The box on screen takes it from here; one that opens now reads it above.
    setPrefill({ session: k, text: u.text });
    // Back in a draft being left: it stays.
    if (draft && k === draftKey(draft.id)) setDraft({ ...draft, leaving: false });
    if (k === (draft ? draftKey(draft.id) : shownId)) return;
    nextSend();
    setAwaitedTurn(null);
    setAwaitedSession(null);
    if (u.session) {
      leaveDraft(u.session);
      chooseSession(u.session);
    } else if (u.setup) {
      const made = draftOf(++draftSeq.current, u.setup);
      draftsMade.current.set(draftKey(made.id), made);
      setDraft(made);
    }
    columns.forward('convo');
  };
  const offers = offered && offered.length > 0 && (
    <section className="unsent-offer" aria-label="Not sent">
      <UnsentCards
        list={offered.map((u) => ({ ...u, title: (u.session && titleOf(u.session)) || u.title }))}
        onPutBack={putBack}
        onDismiss={onLetGo}
      />
      {offerSays && <Notice kind="error">{offerSays}</Notice>}
    </section>
  );
  // Load the events of a selected turn that has none yet. Events streamed
  // while they load join them.
  useEffect(() => {
    const s = shownRef.current;
    const turnId = selectedTurnId;
    if (!s || !turnId || s.details[turnId] || !s.session.turnsList.some((t) => t.id === turnId)) return;
    const sessionId = s.session.id;
    const key = `${sessionId}/${turnId}`;
    if (loadingTurnsRef.current.has(key)) return;
    loadingTurnsRef.current.set(key, []);
    dataSource
      .getTurn(sessionId, turnId)
      .then((d) => {
        const streamed = loadingTurnsRef.current.get(key) ?? [];
        setShown((cur) =>
          cur && cur.session.id === sessionId && !cur.details[turnId]
            ? { ...cur, details: { ...cur.details, [turnId]: addTurnEvents(d ?? turnDetail([]), streamed) } }
            : cur
        );
      })
      .catch((err) => console.warn(`Reading turn ${turnId} failed:`, err))
      .finally(() => loadingTurnsRef.current.delete(key));
  }, [dataSource, selectedTurnId, shown]);

  // Select the awaited turn once the session on screen lists it. One to open
  // may be on an older page: those are read until it is there. A read that
  // brings nothing older (it failed), or the last page without it, ends the
  // wait, and the person is told. Declared after the load effect, so this choice wins over the load's default.
  useEffect(() => {
    if (!awaitedTurn || !shown || shown.session.id !== awaitedTurn.session) return;
    const turn = shown.session.turnsList.find((t) => t.id === awaitedTurn.turn);
    if (!turn) {
      if (!awaitedTurn.open || seekingRef.current === awaitedTurn) return;
      const oldest = shown.session.turnsList[0]?.id ?? '';
      if (!shown.older || awaitedTurn.open.past === oldest) {
        setUnopened(awaitedTurn.open.error);
        setAwaitedTurn(null);
        return;
      }
      seekingRef.current = awaitedTurn;
      const { open } = awaitedTurn;
      loadOlderTurns(awaitedTurn.session).then(() => setAwaitedTurn((a) => (a === awaitedTurn ? { ...a, open: { ...open, past: oldest } } : a)));
      return;
    }
    if (awaitedTurn.open) clickTurn(turn);
    else selectTurnLevel(turn);
    setSelection(null);
    setAwaitedTurn(null);
  }, [shown, awaitedTurn]);

  // The level on screen. No turn shows the session (a session with no turns
  // yet), whatever was selected before; a call that is not in the shown turn
  // shows the turn.
  const callShown = !!selectedTurn?.detail?.modelCalls.some((p) => p.requested.id === selectedCallId);
  const shownLevel: Level = !selectedTurn ? 'session' : level === 'call' && !callShown ? 'turn' : level;
  const dialogOpenRef = useRef(false);
  // The page of its own on screen, if any. A source without the page's
  // routes shows the cockpit at that address instead.
  // A page of its own counts as a dialog: Esc leaves the cockpit under it as it is.
  dialogOpenRef.current = newSession !== null || agentsDialog !== null || pageShown;

  // Esc first leaves a focused text box, then collapses an open row in the
  // turn panel, then closes the panel. The panel's Session and Turn links
  // step up a level.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || composing(e) || dialogOpenRef.current) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.isContentEditable)) {
        t.blur();
        return;
      }
      if (agentsMenuRef.current) {
        setAgentsMenu(false);
        return;
      }
      if (!panelOpenRef.current) return;
      if (panelEscRef.current?.()) return;
      closePanelRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const foot: FootProps = { nav, version: version ? versionLabel(version) : undefined, sourceLabel, streamUp, onDisconnect, disconnectLabel };
  // The pages of their own, each at its address. A source without the
  // page's routes shows the cockpit.
  if (pageShown && page === 'apps') {
    return (
      <AppsPage
        api={appsApi!}
        {...foot}
      />
    );
  }
  // The agents, in the column of the cockpit and the map, and on their page.
  const agentsProps = {
    foot,
    agents: savedAgents ?? [],
    saved: savedAgent,
    reading: !!dataSource.listAgents && !savedAgents && !agentsFailed,
    onAddAgent: canKeepAgents ? () => setAgentsDialog({}) : undefined,
    onEditAgent: canKeepAgents && dataSource.updateAgent ? (a: SavedAgent) => setAgentsDialog({ edit: a }) : undefined,
    onRemoveAgent: canKeepAgents && dataSource.removeAgent ? removeAgent : undefined,
    keyMade: keysApi?.made,
    feed,
    subscriptions: subs,
    secrets,
    machines: runners.runners,
    onOpenSignIn: openSignIn,
  };
  const agentsColumn = () => <AgentsColumn {...agentsProps} />;
  // The agent dialog, opened by the Agents column's New and Edit: drawn on
  // the cockpit, the map, the Agents page and the Packages page alike.
  // Add machine, over any page and over the form that led to it.
  const onAddMachine = dataSource.makeJoinCode && dataSource.address ? (machine?: RunnerInfo) => setAddMachine({ machine }) : undefined;
  // Only where the machines were read, and there is none.
  const firstMachine = onAddMachine && runners.runners?.length === 0 ? () => onAddMachine() : undefined;
  const addMachineEl = addMachine && onAddMachine && (
    <AddMachineDialog
      address={dataSource.address!}
      makeCode={(machine) => dataSource.makeJoinCode!(machine)}
      runners={runners.runners}
      machine={addMachine.machine}
      onClose={() => setAddMachine(null)}
    />
  );
  const agentsDialogEl = agentsDialog && canKeepAgents && (
    <AgentsDialog
      loadHarnesses={loadHarnesses}
      createAgent={(f) => dataSource.createAgent!(f)}
      updateAgent={(id, f) => dataSource.updateAgent!(id, f)}
      secrets={secrets}
      saveSecret={
        secretsApi && {
          put: secretsApi.put,
          onSaved: (now) => {
            setSecrets((l) => [...(l ?? []).filter((x) => x.name !== now.name), now]);
            setSecretsReads((n) => n + 1);
          },
          onStale: () => setSecretsReads((n) => n + 1),
        }
      }
      agents={savedAgents}
      loadModels={dataSource.getModels ? loadModels : undefined}
      loadPackages={dataSource.listAgentPackages ? loadPackages : undefined}
      readPackage={dataSource.getAgentPackage ? readPackage : undefined}
      edit={agentsDialog.edit}
      kept={agentDraft}
      keys={keysApi}
      onChanged={setSavedAgent}
      stale={agentsDialog.stale}
      machines={runners.runners ?? undefined}
      onAddMachine={firstMachine}
      onClose={() => {
        agentDraft.current = null;
        setAgentsDialog(null);
      }}
    />
  );
  // The map: the cockpit's frame, the Agents column as always, then the map.
  if (pageShown && page === 'map') {
    return (
      <div id="app" className="nopanel map-page">
        {agentsColumn()}
        <MapPage
          tree={tree}
          names={names}
          archived={showArchived}
          machineName={severalMachines ? nameOfMachine : undefined}
          // A node opens its session in the cockpit, as a card click does.
          onOpen={(id) => {
            setDraft(null);
            goPage('cockpit');
            openSession(id);
            columns.forward('convo');
          }}
          // Back to the cockpit, with the session he came from still open
          // (or none).
          onClose={() => goPage('cockpit')}
        />
        {agentsDialogEl}
        {addMachineEl}
      </div>
    );
  }
  if (pageShown && page === 'agents') {
    return (
      <>
        <AgentsPage {...agentsProps} machinesError={watchHomes ? runners.error : undefined} />
        {agentsDialogEl}
        {addMachineEl}
      </>
    );
  }
  if (pageShown && page === 'keys') {
    return (
      <ApiKeysPage
        {...foot}
        api={keysApi!}
        feed={feed}
        drafts={lineDrafts.current}
        names={names}
        onOpenAgent={nav.agents && ((id) => goPage('agents', `#${id}`))}
      />
    );
  }
  if (pageShown && page === 'models') return <ModelsPage {...foot} api={secretsApi!} agents={savedAgents} everyAgent={seesAll} />;
  if (pageShown && page === 'automations') {
    return (
      <AutomationsPage
        {...foot}
        source={dataSource}
        agents={savedAgents}
        names={names}
        feed={feed}
        titleOf={titleOf}
        onOpenSession={(id) => {
          goPage('cockpit');
          openSession(id);
          columns.forward('convo');
        }}
      />
    );
  }
  if (pageShown && page === 'integrations') return <IntegrationsPage {...foot} source={dataSource} onNew={nav['packages#integrations']} onToken={nav.tokens} />;
  if (pageShown && page === 'tokens') return <TokensPage {...foot} source={dataSource} api={secretsApi!} />;
  if (pageShown && page === 'packages') {
    return (
      <>
        <PackagesPage {...foot} source={dataSource} saved={savedAgent} onAgent={setSavedAgent} />
        {agentsDialogEl}
        {addMachineEl}
      </>
    );
  }
  if (pageShown && page === 'machines') {
    return (
      <>
      <MachinesPage
        {...foot}
        machines={
          loadRunners
            ? {
                runners: runners.runners,
                agents: savedAgents,
                names,
                keys: joinedKeys,
                error: runners.error,
                pending: runners.pending,
                reload: runners.reload,
                actions: runnerActions,
                onAdd: onAddMachine,
                setTurnsAtOnce: dataSource.setTurnsAtOnce ? (id, n) => dataSource.setTurnsAtOnce!(id, n) : undefined,
                queue: queueView ? { turns: queueView.turns, error: queueView.error, titleOf } : undefined,
              }
            : undefined
        }
      />
      {addMachineEl}
      </>
    );
  }

  // The sessions are not read yet, or one is picked, or the newest is about to
  // be, and is not read yet.
  const opening = !sessionView && (loading || selectedSessionId !== null || !!openFirst);

  return (
    <FoldersContext.Provider value={folders}>
    <UnseenSession.Provider value={unseenSession}>
    <div
      id="app"
      className={`${panelOpen ? 'panel' : 'nopanel'}${agentsMenu && columns.narrow ? ' agents-open' : ''}`}
      data-column={columns.column}
    >
      {agentsMenu && columns.narrow && (
        <div className="agents-scrim" aria-hidden="true" onClick={() => setAgentsMenu(false)} />
      )}
      {agentsColumn()}

      <SessionsColumn
        sessions={personSessions}
        nodeOf={tree.node}
        // Only with something on it: the map leaves out what is archived, as the list does.
        onMap={tree.roots.some((n) => showArchived || !n.row.archived) ? () => goPage('map') : undefined}
        listAgent={listAgent}
        onListAgent={savedAgents && savedAgents.length > 0 ? setListAgent : undefined}
        live={dataSource.subscribe ? liveTurns : undefined}
        // A narrow screen shows the Sessions column alone, and every card is
        // a button that opens its conversation, the one open before included.
        selectedSessionId={(draft && !draft.leaving) || (columns.narrow && columns.column === 'sessions') ? null : selectedSessionId}
        onSelectSession={(sessId) => {
          // The session already on screen, tapped on a narrow screen: only
          // its column opens. A send in it still selects its turn.
          if (sessId === selectedSessionId && (!draft || draft.leaving)) {
            columns.forward('convo');
            return;
          }
          leaveDraft(sessId);
          nextSend();
          setAwaitedTurn(null);
          setAwaitedSession(null);
          chooseSession(sessId);
          columns.forward('convo');
        }}
        onAgents={() => setAgentsMenu(true)}
        // New session starts on the selected agent when it is a saved one.
        // With no agent saved yet, New waits: the column and the chat say to add one first.
        onNewSession={
          canStart && (!canKeepAgents || (savedAgents?.length ?? 0) > 0)
            ? () => setNewSession({ agent: usualAgentId })
            : undefined
        }
        onRename={renameSession}
        agents={savedAgents}
        empty={!loading && personSessions.length === 0}
        emptyState={
          columns.narrow && noAgentYet
            ? <NextStepHint step={{ kind: 'add-agent' }} onAddAgent={() => setAgentsDialog({})} />
            : undefined
        }
        noAgentYet={noAgentYet}
        showArchived={showArchived}
        archivedCount={archivedCount}
        onToggleArchived={archivedCount > 0 || showArchived ? () => setShowArchived((v) => !v) : undefined}
      />

      {draft ? (
        <ConvoColumn
          key={`draft-${draft.id}`}
          session={{
            ...emptyRow(`draft-${draft.id}`),
            agent: draft.req.agent,
            title: draft.title || 'New session',
            folder: draft.req.folder,
            folder_ref: draft.req.folder_ref,
            ...(draft.req.scratch ? { noFolder: true, runner: draft.req.machine } : {}),
            mode: 'direct',
            resumable: true,
            turnsList: [],
          }}
          resumable
          focusOnOpen
          savedDraft={boxes.get(draftKey(draft.id))}
          again={again}
          offers={offers}
          prefill={prefill}
          onPrefillTaken={() => setPrefill(null)}
          onDraftChange={onDraftChange}
          onTextBack={textBack}
          onSend={draft.leaving ? undefined : sendDraft}
          pending={pendingBySession[draftKey(draft.id)] ?? NO_PENDING}
          onCancelQueued={cancelQueued}
          onPending={(u: PendingUpdate) => setPendingBySession((m) => ({ ...m, [draftKey(draft.id)]: u(m[draftKey(draft.id)] ?? []) }))}
          selectedTurn={null}
          onSelectTurn={() => undefined}
          level="session"
          panelOpen={false}
          agentName={nameOf(draft.req.agent)}
          agents={savedAgents}
          names={names}
          defaultAgent={draft.req.agent}
          agentStatus={agentStatus}
          onRename={async (_id, t) => setDraft((d) => (d ? { ...d, title: t.trim() } : d))}
          onBack={() => columns.back('convo')}
        />
      ) : sessionView ? (
        <ConvoColumn
          // A session started from a draft keeps the draft's column, so the text
          // being typed, and the focus, stay when it replaces the draft.
          key={pendingKey(sessionView.id)}
          session={sessionView}
          resumable={sessionView.resumable}
          agentRemoved={own.id !== own.harness && names.gone(own.id)}
          archived={sessionView.archived}
          open={sessionView.open}
          onSend={sendMessage}
          getMessage={getMessage}
          notes={notes[sessionView.id]}
          onDelivered={readGiven}
          feed={feed}
          sessionOf={sessionOf}
          prefill={prefill}
          onPrefillTaken={() => setPrefill(null)}
          savedDraft={boxes.get(sessionView.id)}
          again={again}
          offers={offers}
          onDraftChange={onDraftChange}
          onTextBack={textBack}
          queuedTurn={queuedTurn}
          keyed={!!dataSource.queuedTurn}
          pending={pendingBySession[pendingKey(sessionView.id)] ?? NO_PENDING}
          queuedTurns={queuedRows}
          onNearTurns={dataSource.getTurnText ? (ids: string[]) => loadNear(sessionView.id, ids) : undefined}
          older={!!shown?.older}
          onLoadOlder={dataSource.getOlderTurns ? loadOlderShown : undefined}
          onPending={onPending}
          onStop={stopTurn}
          onCancelQueued={cancelQueued}
          stopping={stopping}
          live={dataSource.subscribe ? liveTurns[sessionView.id] : undefined}
          selectedTurn={selectedTurn}
          onSelectTurn={clickTurn}
          onOpenError={openTurnError}
          level={shownLevel}
          panelOpen={panelOpen}
          agentName={nameOf(sessionView.agent)}
          agents={savedAgents}
          names={names}
          agentStatus={agentStatus}
          state={shownRow?.state}
          replyFacts={replyFacts}
          waits={runningAsks(tree, sessionView.id)}
          onStopAsked={cancelQueued}
          onOpenSession={openSession}
          onOpenTurn={openTurnOf}
          unopened={unopened ?? undefined}
          onUnopenedSeen={() => setUnopened(null)}
          onRename={renameSession}
          onArchiveSession={archiveSession}
          goesWith={shownGoesWith}
          listsEvery={keysApi && (() => listsEverySession(keysApi))}
          archive={archive(sessionView.id)}
          machineName={nameOfMachine}
          onExport={exportSession}
          hidden={columns.narrow && columns.column !== 'convo'}
          commands={commandsBySession[sessionView.id]}
          onBack={() => columns.back('convo')}
        />
      ) : opening ? (
        <main id="convo">
          <header id="c-head" className="colhead">
            <BackButton label="Sessions" onClick={() => columns.back('convo')} />
          </header>
          <div id="c-msgs" className="colbody c-empty">
            {openError === null ? <Loading /> : <ReadError error={openError} onAgain={readAgain} />}
          </div>
          {offers}
        </main>
      ) : (
        <main id="convo">
          <header id="c-head" className="colhead">
            <BackButton label="Sessions" onClick={() => columns.back('convo')} />
            <div className="colhead-title">{sessions.length === 0 ? `No ${SESSIONS} yet` : `No ${SESSION} selected`}</div>
          </header>
          <div id="c-msgs" className="colbody c-empty">
            {firstStep ? (
              <NextStepHint
                step={firstStep}
                onAddAgent={canKeepAgents ? () => setAgentsDialog({}) : undefined}
                onSignIn={
                  openSignIn
                    ? (id) => {
                        const agent = savedAgents?.find((x) => x.id === id);
                        if (agent) openSignIn(agent);
                      }
                    : undefined
                }
                onNewSession={(agent) => setNewSession({ agent })}
              />
            ) : (
              <p className="empty">
                {sessions.length === 0
                  ? `${Sessions} show here when an agent runs through ${PRODUCT}.`
                  : `Pick a ${SESSION} from the list.`}
              </p>
            )}
          </div>
          {offers}
        </main>
      )}

      {/* Between 900 and 1200px the panel lies over the chat: a scrim covers
          the chat, and a click on it closes the panel (styles/narrow.css). */}
      {panelOpen && <div className="panel-scrim" aria-hidden="true" onClick={closePanel} />}
      <div className="panel-slot" hidden={!panelOpen}>
      {opening ? (
        // The conversation says it loads; the panel comes with it.
        <section id="right">
          <PanelHead up={[]} onClose={closePanel}>
            {null}
          </PanelHead>
        </section>
      ) : (
      <RightPanel
        turn={selectedTurn}
        totalTurns={turnTotal(turns)}
        older={!!shown?.older}
        onLoadOlder={dataSource.getOlderTurns ? loadOlderShown : undefined}
        selection={selection}
        onSelectEvent={selectEvent}
        level={shownLevel}
        session={sessionView}
        sessionCostUsd={sessionView?.cost_usd}
        sessionCostComplete={sessionView?.cost_complete}
        agentName={nameOf(own.id || sessionView?.agent, sessionView?.agent)}
        agentTip={tipOf(own.id)}
        machineName={nameOfMachine}
        callId={selectedCallId}
        onLevel={(l) => {
          dropOpening();
          if (l === 'session') selectSessionLevel();
          else setLevel(l);
        }}
        onSelectTurn={(t) => {
          dropOpening();
          selectTurnLevel(t);
        }}
        onSelectCall={selectCall}
        onOpenEvent={openEvent}
        loadContext={loadContext}
        loadTurn={loadTurn}
        live={!!dataSource.subscribe}
        onClose={closePanel}
        escRef={panelEscRef}
        loadTurnContext={dataSource.getTurnContext ? loadTurnContext : undefined}
        loadSessionContext={dataSource.getSessionContext ? loadSessionContext : undefined}
        panelOpen={panelOpen}
        // Streamed events bump turnRev; a fresh snapshot (the stream restarts,
        // e.g. on returning to a hidden tab) bumps reloadKey. Either means the
        // turn's data may have moved since the fetching tabs last read — a
        // stream that was down could have missed its end — so fold in both.
        rev={selectedTurn ? (turnRev[selectedTurn.id] ?? 0) + reloadKey : 0}
        tabs={panelTabs}
      />
      )}
      </div>

      {newSession && canStart && (
        <NewSessionDialog
          loadAgents={loadSaved}
          loadHarnesses={dataSource.getHarnesses ? loadHarnesses : undefined}
          savedAgents={savedAgents}
          harnessList={harnessList}
          onStart={startRun}
          folders={foldersRead.list ?? (foldersReading ? null : NO_FOLDERS)}
          foldersReading={foldersReading}
          folderPaths={pathOfFolder}
          machines={runners.runners === undefined ? null : (runners.runners ?? [])}
          machinesError={runners.error}
          onRetryMachines={runners.reload}
          browseFolder={dataSource.browseFolder ? (machine, path) => dataSource.browseFolder!({ machine, path }) : undefined}
          makeFolder={dataSource.makeFolder ? (machine, path, name) => dataSource.makeFolder!({ machine, path, name }) : undefined}
          onClose={() => setNewSession(null)}
          initialAgent={newSession.agent}
          onAddMachine={firstMachine}
          onAddAgent={
            canKeepAgents
              ? () => {
                  setNewSession(null);
                  setAgentsDialog({});
                }
              : undefined
          }
        />
      )}
      {agentsDialogEl}
      {addMachineEl}
    </div>
    </UnseenSession.Provider>
    </FoldersContext.Provider>
  );
};

export default App;
