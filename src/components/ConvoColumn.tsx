import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Again, SendFailure, sendFailure } from '../data/unsent';
import { formatElapsed, liveStatus, LiveTurn, RUNNER_WAIT_MS, steadyNow, printed, ToolCard, toolGroups } from '../data/liveStatus';
import { harnessName, neverStarted, turnDetail, turnNotes } from '../data/turns';
import { Answer, CockpitEvent, Level, placeOf, QueuedTurn, SavedAgent, SessionDetail, SessionEventsOptions, SessionPlace, ShellRun, Started, Turn, TurnOrigin } from '../types';
import { useNow } from '../utils/useNow';
import { composing } from '../utils/composing';
import { Markdown } from './Markdown';
import { clip, formatCost, formatTokens, stateLabel, turnStateClass } from '../utils/format';
import { Cost } from './Cost';
import { folderLabel, sessionFolderRef, useFolders } from '../data/folders';
import { LiveLine } from './LiveLine';
import { doingLook, kindOf, nodeTitle, sessionTitle, SHELL_HARNESS, TreeNode, turnsBelow } from '../data/tree';
import { sessionAgent } from '../data/sessionAgent';
import { MODE_WORD } from '../data/agentMode';
import { bangLine, turnCommand } from '../data/commands';
import { TitleEdit } from './TitleEdit';
import { ArrowDownIcon, CopyButton, PencilIcon, SessionStatus } from './Icons';
import { CommandLine } from './CommandLine';
import { ShellEntry } from './ShellEntry';
import { Button, KindPill } from './Controls';
import { waitWord } from '../data/waitWord';
import { stateTone, stateWord, turnAtWork, turnState, TurnState } from '../data/turnState';
import { AGENTBUS, Notice as AgentBusNotice, noticeAgent, noticeOf, noticeTitle } from '../data/notice';
import { commandResult, deliveredResult, isCommandResult, isReplyCard } from '../data/replies';
import { ArchiveRead } from '../data/lifecycle';
import { ArchivedNote } from './ArchivedNote';
import { agentTip } from './AgentsDialog';
import { ConfirmDialog } from './Dialog';
import { KeyLinks, Notice } from './Notice';
import { hasError } from './TurnError';
import { nameWords, stepTitle } from '../data/automations';
import { RunLink } from './RunLink';
import { NO_FOLDER, PRODUCT, SESSION, SESSIONS, STATE } from '../words';
import { formatDuration, formatWhen } from '../utils/format';
import { commandsAfter } from '../data/shell';
import { BackButton } from './BackButton';
import { endTop, followsEnd, replyStartTop } from '../utils/autoscroll';
import { earlierTurns, turnTotal } from '../data/turnRows';
import { ListFeed, READ_TRIES, useListRead } from '../data/listEvents';
import { fromPerson, MessageState, notSteeredLine, senderName, SessionNotes, SteerNote, steerOf } from '../data/steer';
import { breadcrumb, CrumbSession, shownAskers } from '../data/breadcrumb';

interface ConvoColumnProps {
  session: SessionDetail;
  selectedTurn: Turn | null;
  onSelectTurn: (turn: Turn) => void;
  // Opens a failed turn where its panel shows the whole error. Absent: as
  // onSelectTurn.
  onOpenError?: (turn: Turn) => void;
  // A step of a turn, shown whole in the turn panel.
  onOpenStep?: (turn: Turn, eventId: string) => void;
  // The selected level. While the panel is open on a turn or one of its
  // calls, that turn carries the mark; at the session level, and while the
  // panel is closed, nothing here does.
  level?: Level;
  panelOpen?: boolean;
  // The agent's name, for the message box.
  agentName?: string;
  // From the session's row: whether the service takes a next message, and
  // whether a run still holds the session open.
  resumable?: boolean;
  open?: boolean;
  // The session's own agent was removed: only a "!" command still runs in it.
  // The words for it are the session's why.
  agentRemoved?: boolean;
  // Given only when the source can continue sessions. Rejects with the API's
  // message. agent is the saved agent a new session's first message goes to
  // (defaultAgent); a session that has an agent keeps it, so its messages
  // name none and run on it. key is the
  // message's idempotency_key, which its turn carries. A message sent while
  // a turn runs is queued behind it: the answer says queued.
  onSend?: (prompt: string, agent: string | undefined, key: string) => Promise<Started | undefined | void>;
  // Reads where a message offered to the running turn stands (data/steer.ts).
  getMessage?: (session: string, message: string) => Promise<MessageState | null>;
  // What the session's turns were given while they worked. A message a turn on
  // screen holds shows in that turn alone; until then it waits at the end.
  notes?: SessionNotes;
  // The service says this turn was given a message no note held here carries.
  // True: the turn is before the oldest one loaded. Else its notes are read, and
  // come in notes. Rejects when the turn's place could not be read.
  onDelivered?: (session: string, turn: string) => Promise<boolean>;
  // Says when a sent message's turn changed; without it they are polled.
  feed?: ListFeed;
  // Finds a session by id in the list the cockpit holds, to show where this
  // one sits in the tree of asks (data/breadcrumb.ts). Absent: no breadcrumb.
  sessionOf?: (id: string) => CrumbSession | undefined;
  // Reads a queued message's turn by its id, so one that ends without
  // starting shows as failed rather than queued for good.
  queuedTurn?: (session: string, turn: string) => Promise<QueuedTurn>;
  // The source lists each turn's idempotency_key, so a sent message leaves
  // the list only when its own turn is listed. Without it, any newer turn
  // ends a message that is not failed.
  keyed?: boolean;
  // The session's pending messages, kept by the caller so they outlive a
  // switch to another session and back. Absent: kept here.
  pending?: Pending[];
  onPending?: (update: PendingUpdate) => void;
  // The session's turns the record lists as queued (GET /api/v0/turns lists
  // them first), whoever asked for them: another agent, a delivered result,
  // another browser. Shown with the browser's own just-sent messages, once each:
  // a message whose turn (or key) the record lists is the record's.
  queuedTurns?: QueuedRow[];
  // The saved agents, to name them. A session has one agent, fixed by its
  // first turn: the header names it. Each turn's header names the agent that
  // ran it.
  agents?: SavedAgent[];
  // The agent a new session (no turn yet) was started on: its first message
  // goes there.
  defaultAgent?: string;
  // What keeps the session's agent from running, shown beside its name in the header.
  agentStatus?: (agent: SavedAgent) => React.ReactNode;
  // The state of the session's latest turn (A2A names), from its row: shown
  // as an icon in the header.
  state?: TurnState;
  // A delivered answer's facts, for its reply card: the words of the ask it
  // answers when the cockpit has them. Absent: the card shows what the turn
  // itself carries.
  replyFacts?: (origin: TurnOrigin) => { ask?: string };
  // Given only when the source can stop a turn. Rejects with the API's message.
  onStop?: (turn: Turn) => Promise<void>;
  // Stops a queued message's turn before it starts (POST
  // /api/v0/turns/{id}/stop): its Cancel, and its Edit, which then puts the
  // text back in the box to send again. not-running: it started or ended
  // first. Absent: a queued message offers neither.
  onCancelQueued?: (turn: string) => Promise<'stopping' | 'not-running'>;
  // Told which turns are on screen or near it, as the chat scrolls, so their
  // text is read only then.
  onNearTurns?: (turns: string[]) => void;
  // The session has older turns than turnsList holds. onLoadOlder reads the
  // next older page; the chat asks for it as the person scrolls near the
  // top, and it settles when the read is done.
  older?: boolean;
  onLoadOlder?: () => Promise<void>;
  // Stops a turn by its id (POST /api/v0/turns/{id}/stop): the Stop of a
  // row in Waiting on stops every turn under way in that session and below.
  onStopAsked?: (turn: string) => Promise<'stopping' | 'not-running'>;
  // The message box takes the focus when this conversation opens: a new
  // session, whose first message is typed here.
  focusOnOpen?: boolean;
  // The turns the person asked to stop that have not ended yet.
  stopping?: ReadonlySet<string>;
  // Given only by a source that streams: the session's latest turn with its
  // events. A running turn then shows one live status line where its reply
  // will be. Recorded data has none, and its turns show as they are.
  live?: LiveTurn;
  // A prompt to put in the message box. It replaces the draft once, and is
  // then handed back with onPrefillTaken. The person edits it and presses
  // Send; nothing is sent by itself.
  prefill?: { session: string; text: string } | null;
  onPrefillTaken?: () => void;
  // What the person had typed in this session's box when they last left it,
  // kept by the caller so it outlives a switch to another session and back.
  // onDraftChange hands back each change. Absent: kept here only.
  savedDraft?: string;
  // By session, the message its box holds that was sent before (data/unsent.ts).
  // Absent: kept here only.
  again?: Map<string, Again>;
  // What stands over the message box: the texts on offer.
  offers?: React.ReactNode;
  onDraftChange?: (sessionId: string, text: string) => void;
  // Text that goes back in the box of a session that has left the screen.
  onTextBack?: (sessionId: string, text: string) => void;
  // The sessions this session asked (ask_agent, review_turn, run_command)
  // that are still under way (data/tree.ts runningAsks): one level only. Each
  // is one line in Waiting on, above the message box, gone when its work
  // ends. Its link opens it, and it shows its own asks the same way.
  waits?: TreeNode[];
  // Opens the turn of another session on the tab with its error: the work a
  // result card is about. false: that turn cannot be read, and nothing opened.
  // error is what the card has of it.
  onOpenTurn?: OpenTurn;
  // The error of such a turn that was not found once this session, its own, was
  // open: said under the header until onUnopenedSeen.
  unopened?: string;
  onUnopenedSeen?: () => void;
  // Opens another session: the one asked work runs in, from its running line
  // and from the turn that delivered its result. Without it, no link shows.
  onOpenSession?: (sessionId: string) => void;
  // Given when the source can name sessions: a new title for this one.
  // Rejects with the API's words.
  onRename?: (sessionId: string, title: string) => Promise<void>;
  // The session's "!" commands from before AgentBus 0.5, oldest first, shown
  // read-only between its turns. A "!" message now runs its line as a turn
  // of the shell agent in this session, shown as a command.
  commands?: ShellRun[];
  // Back to the Sessions column, on a narrow screen (src/columns.ts).
  onBack?: () => void;
  // True when the session is archived (hidden from the default list). The
  // convo still works and still takes a turn.
  archived?: boolean;
  // Given when the source can archive a session: Archive hides it from the
  // list, Unarchive shows it again. Rejects with the API's words.
  onArchiveSession?: (sessionId: string, archived: boolean) => Promise<void>;
  // What the archive of an archived one removed (data/lifecycle.ts).
  archive?: ArchiveRead;
  // The open sessions below, which an archive takes too (data/tree.ts), and
  // whether the cockpit's key lists every session. Absent: none, and it does.
  goesWith?: string[];
  listsEvery?: () => Promise<boolean>;
  // A machine's name, by its con_ id.
  machineName?: (id: string) => string;
  // Given when the source keeps a record: Export saves the session's events
  // as one .jsonl file, reporting progress and stopping when the signal is
  // aborted. Rejects with the API's words.
  onExport?: (sessionId: string, opts: SessionEventsOptions) => Promise<void>;
  // On a narrow screen, whether another column (Sessions or a turn) is shown
  // in place of this one. A running export stops when the conversation is
  // hidden this way, as it does on unmount: its Cancel would be out of reach.
  hidden?: boolean;
}

// What an archive does and how it comes back, in the line its confirm says. A
// session with no folder loses its scratch files.
export const archiveLine = (place: SessionPlace) =>
  place === 'none'
    ? 'It leaves the list, and its scratch files are lost, unless another open session shares them. To bring it back, unarchive it.'
    : 'It leaves the list. To bring it back, unarchive it.';

// The open sessions an archive takes too, in the confirm. Without a count when
// the cockpit may not hold all of them; undefined when there are none.
export function goesWithLine(n: number, whole: boolean): string | undefined {
  if (!whole) return `Any open ${SESSION} it opened goes with it.`;
  return n === 0 ? undefined : n === 1 ? `1 ${SESSION} it opened goes with it.` : `${n} ${SESSIONS} it opened go with it.`;
}

// What Archive or Unarchive does, on hover.
const archiveTip = (archived: boolean, place: SessionPlace) => (archived ? `Show this ${SESSION} in the list again` : archiveLine(place));

// The name of the agent that ran a turn: its saved agent's, else its
// harness's. Empty when the turn names none.
export function turnAgentName(turn: Turn, agents?: SavedAgent[]): string {
  const id = turn.agentId ?? turn.agent;
  const saved = id ? agents?.find((a) => a.id === id) : undefined;
  if (saved) return saved.name;
  return turn.agent ? harnessName(turn.agent) : '';
}

// A turn header's agent and model, each said once. An agent's default name is
// its harness and model ("Codex · deepseek/deepseek-v4.1-flash"), so when the
// name's last part, or the whole name, is the turn's recorded model, the model
// shows once, as its own fact. The name comes back split at " · ", so the
// header can break between its parts.
export function turnHeadFacts(ranBy: string, model?: string): { agent: string[]; model?: string } {
  const agent = ranBy ? ranBy.split(' · ').filter((p) => p !== '') : [];
  if (model && agent.length > 0 && agent[agent.length - 1] === model) agent.pop();
  return { agent, model: model || undefined };
}

// A refusal of a message, for the screen: the agent named by its name, never
// its id, and without the API's pointer to its own routes.
export function refusalText(msg: string, agentId?: string, agentName?: string): string {
  let out = msg;
  if (agentId && agentName) out = out.split(agentId).join(agentName);
  return out.replace(/\s*\((?:GET|POST|PUT|PATCH|DELETE) \/api\/[^)]*\)/g, '').trim();
}

// Where a session runs, for the label in its header: a Direct session's
// folder (its last part, the whole on hover), Copy for an old one, or that it
// has no folder.
// None when a Direct session names no folder.
export function sessionWhere(place: SessionPlace, folder: string | undefined, machine?: string): { text: string; tip?: string } | null {
  if (place === 'none') return { text: NO_FOLDER, tip: `Works in scratch files${machine ? ` on ${machine}` : ''}` };
  if (place !== 'direct') return { text: MODE_WORD[place] };
  if (!folder) return null;
  return { text: folder.replace(/\/+$/, '').split('/').pop() || folder, tip: `Works in ${folder} as it is` };
}

// The name of an agent an origin names: a saved agent's id, else a harness.
export function agentNameOf(id: string | undefined, agents?: SavedAgent[]): string {
  if (!id) return 'an agent';
  return agents?.find((a) => a.id === id)?.name ?? harnessName(id);
}

// The agent a result is from: its saved name, else the name AgentBus wrote in
// the result (the agent may be removed since).
function resultAgent(id: string | undefined, notice: AgentBusNotice | null, agents?: SavedAgent[]): string {
  return agents?.find((a) => a.id === id)?.name ?? (notice && noticeAgent(notice)) ?? agentNameOf(id, agents);
}

// The line above what AgentBus sent, by its kind.
const sentWords = (notice: AgentBusNotice | null, kind = 'Note') => `${notice ? noticeTitle(notice) : kind}, sent by ${PRODUCT}`;

// What AgentBus sent, in the dashed box of a delivered text.
const Delivered: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="m-user from-agent">
    <div dir="auto" className="bubble delivered">
      {children}
    </div>
  </div>
);

// A link to another session: the one asked work ran in, or the one that
// asked. Its text is the line it stands in for. Its click opens that session
// only, not the turn it sits in.
const OpenSessionLink: React.FC<{ session: string; onOpen: (id: string) => void; children: React.ReactNode }> = ({
  session,
  onOpen,
  children,
}) => (
  <Button
    kind="link"
    className="origin-link"
    data-session-link={session}
    onClick={(e) => {
      e.stopPropagation();
      onOpen(session);
    }}
  >
    {children}
  </Button>
);

// The line above a turn's message when the person did not type it: a
// delivered result names the agent that did the work, and is a link to the
// session it ran in, which is off the sessions list; a retry says it is one;
// an asked turn says so, and is a link back to the session that asked. A turn a
// step of an automation started, and the result of a run, link to that run.
const OriginLine: React.FC<{ turn: Pick<Turn, 'origin' | 'retry'>; notice: AgentBusNotice | null; agents?: SavedAgent[]; onOpenSession?: (id: string) => void }> = ({
  turn,
  notice,
  agents,
  onOpenSession,
}) => {
  const o = turn.origin;
  if (!o && !turn.retry) return null;
  const label =
    o?.kind === 'asked' ? (
      'Asked by another agent'
    ) : o?.automation ? (
      <RunLink run={o.run}>
        {stepTitle(o) ?? `Result of ${o.title ?? nameWords(o.automation)}, sent by ${PRODUCT}`}
      </RunLink>
    ) : !o ? (
      sentWords(notice, 'Retry')
    ) : (
      <>
        {'Result from '}
        <b>{resultAgent(o.agent, notice, agents)}</b>, sent by {PRODUCT}
      </>
    );
  return (
    <div className="m-origin">
      {o?.session && !o.automation && onOpenSession ? (
        <OpenSessionLink session={o.session} onOpen={onOpenSession}>
          {label}
        </OpenSessionLink>
      ) : (
        label
      )}
    </div>
  );
};

type OpenTurn = (session: string, turn: string, error: string) => Promise<boolean>;

// The error on a result card: one line that opens the turn it is about, which
// has it whole. With no turn to open, or one that cannot be read, the card shows
// all it has of it.
const CardError: React.FC<{ error: string; onOpen?: (error: string) => Promise<boolean> }> = ({ error, onOpen }) => {
  const [unread, setUnread] = useState(false);
  if (!onOpen || unread)
    return (
      <>
        <div className="why whole">
          <KeyLinks text={error} />
        </div>
        {unread && <div className="reply-more">Its turn cannot be read.</div>}
      </>
    );
  return (
    <Button
      kind="link"
      className="why err-line"
      onClick={async (e) => {
        e.stopPropagation();
        if (!(await onOpen(error))) setUnread(true);
      }}
    >
      {error}
    </Button>
  );
};

// A delivered answer as a reply card, never as the person's message: from
// which agent, which ask it answers, the asked turn's state, the result, and a link to
// the thread that answered. The card leaves out the prose AgentBus wraps the
// result in; the turn's own prompt still holds it all (the turn panel).
const ReplyCard: React.FC<{
  // The name of the agent it is from, and the result's own text.
  agent: string;
  text: string;
  files: { folder?: string };
  // The message it answers, the ask in words when it is known, and the session
  // the work ran in. Absent on a result given to a turn while it worked.
  replyTo?: string;
  ask?: string;
  session?: string;
  // The turn of the work, when the record names it; else the result's text does.
  turn?: string;
  cut?: boolean;
  onOpenSession?: (id: string) => void;
  onOpenTurn?: OpenTurn;
}> = ({ agent, text, files, replyTo, ask, session, turn, cut, onOpenSession, onOpenTurn }) => {
  const r = deliveredResult(text);
  const [inSession, ofTurn] = session && turn ? [session, turn] : [r.session, r.turn];
  return (
    <ResultCard
      kind="Reply"
      state={r.state}
      error={r.error}
      onOpenError={onOpenTurn && inSession && ofTurn ? (error) => onOpenTurn(inSession, ofTurn, error) : undefined}
      cut={cut}
      replyTo={replyTo}
      session={session}
      onOpenSession={onOpenSession}
      title={
        <>
          from <b>{agent}</b>
          {(ask ?? replyTo) && (
            <>
              <span className="sep"> · </span>
              answers <span className="reply-ask">{ask ?? replyTo}</span>
            </>
          )}
        </>
      }
    >
      {/* Its own class, not m-agent: the scroll to a turn's reply looks for
          m-agent, and the delivered result is the turn's message. */}
      {r.reply && (
        <div className="reply-body md-reply">
          <Markdown text={r.reply} files={files} />
        </div>
      )}
    </ResultCard>
  );
};

// How a command handed to AgentBus ended: the same card, with its line, its
// exit code, how long it ran and its output. Text that names none of these
// shows as it is.
const CommandCard: React.FC<{ text: string; session?: string; turn?: string; cut?: boolean; onOpenSession?: (id: string) => void; onOpenTurn?: OpenTurn }> = ({
  text,
  session,
  turn,
  cut,
  onOpenSession,
  onOpenTurn,
}) => {
  const r = commandResult(text);
  const facts = [
    // "exit" says only that the exit code tells why.
    r.why && r.why !== 'exit' && r.why.replaceAll('_', ' '),
    r.exit && `exit ${r.exit}`,
    r.ran && `ran ${r.ran}`,
  ].filter(Boolean);
  const output = Object.values(r).some((v) => v !== undefined) ? r.output : text;
  return (
    <ResultCard
      kind="Command"
      state={r.state}
      error={r.error}
      onOpenError={onOpenTurn && session && turn ? (error) => onOpenTurn(session, turn, error) : undefined}
      cut={cut}
      session={session}
      onOpenSession={onOpenSession}
      title={r.line ? <code>{r.line}</code> : 'result'}
    >
      {facts.length > 0 && <div className="reply-more">{facts.join(' · ')}</div>}
      {output && <pre className="tscript sh-out">{output}</pre>}
      {r.note && <div className="reply-more">{r.note}</div>}
    </ResultCard>
  );
};

// The card both are set in: what it is, its state, its error, then the rest.
const ResultCard: React.FC<{
  kind: 'Reply' | 'Command';
  title: React.ReactNode;
  state?: string;
  error?: string;
  onOpenError?: (error: string) => Promise<boolean>;
  cut?: boolean;
  replyTo?: string;
  session?: string;
  onOpenSession?: (id: string) => void;
  children: React.ReactNode;
}> = ({ kind, title, state, error, onOpenError, cut, replyTo, session, onOpenSession, children }) => {
  // The result names the state ("completed", "failed (refused)"). An old one's own
  // word is shown as it is.
  const first = state?.split(/[\s(]/)[0] ?? '';
  const asked = turnState(first);
  const word = asked && state ? stateWord(asked) + state.slice(first.length) : state;
  return (
    <div className={`tcard reply-card${kind === 'Command' ? ' command' : ''}`} data-reply-to={replyTo} data-session-from={session}>
      <div className="reply-h">
        <span className="k">{kind}</span>
        <span className="t">{title}</span>
        {word && (
          <span className={`d ${asked ? stateTone(asked) : ''}`} data-state={asked}>
            {word}
          </span>
        )}
      </div>
      {error && <CardError error={error} onOpen={onOpenError} />}
      {children}
      {/* Only a preview of the result is loaded yet: say so, as a cut
          prompt does, until the whole one arrives. */}
      {cut && <div className="reply-more">…</div>}
      {session && onOpenSession && (
        <div className="reply-foot">
          <OpenSessionLink session={session} onOpen={onOpenSession}>
            Open its {SESSION}
          </OpenSessionLink>
        </div>
      )}
    </div>
  );
};

// True when the page has text selected inside el: the click that ended a drag
// across a reply, say.
export function selectsText(el: Element): boolean {
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || sel.toString().trim() === '') return false;
  return (!!sel.anchorNode && el.contains(sel.anchorNode)) || (!!sel.focusNode && el.contains(sel.focusNode));
}

// The text Edit puts back in the box for a queued message. A command goes
// back with its "!": one sent from this page kept it, and one read from the
// record holds only its line, so it gets it back whatever the line starts
// with ("!! false" was sent as the line "! false").
export function editText(p: Pick<Pending, 'prompt' | 'agent' | 'fromRecord'>): string {
  return p.agent === SHELL_HARNESS && p.fromRecord ? `!${p.prompt}` : p.prompt;
}

// The person's message from the moment it is sent until its turn arrives.
// A message sent and not yet a turn on screen: sending, queued behind the
// session's earlier turns, or accepted and waiting for its turn to show.
export interface Pending {
  key: string;
  prompt: string;
  turnsAtSend: number;
  // pending is steer's (data/steer.ts): offered to the running turn as a note,
  // and no turn on screen shows it yet. A message the service had to run
  // becomes submitted, then its turn. One a turn took is no pending message:
  // the turn that shows it owns it (notes).
  state: 'sending' | 'submitted' | 'accepted' | 'failed' | 'pending';
  // The message's id (POST /api/v0/turns answers it), and its steer answer.
  message?: string;
  steer?: string;
  ahead?: number;
  // From the record: when it may start, why its machine does not take it yet,
  // and whether AgentBus queued it to go on with a turn whose vendor could not
  // be reached (data/waitWord.ts).
  notBefore?: string;
  waitWhy?: string;
  retry?: boolean;
  // When the service answered queued, on the steady local clock (steadyNow).
  queuedAt?: number;
  // The turn's id, once the service answered.
  turn?: string;
  // Why it failed, in the API's words.
  error?: string;
  // How it failed (sendFailure in data/unsent.ts).
  failure?: SendFailure;
  // Refused because the session gives more room than its agent's mode
  // (data/agentMode.ts): the agent, whose dialog the card links to.
  modeAgent?: string;
  // What it was sent with: the agent it named, if any.
  agent?: string;
  // A turn only the record lists (another agent's, a delivered result, another
  // browser's): not this browser's message.
  fromRecord?: boolean;
  // A turn only the record lists, whose prompt has not been read yet: Cancel
  // works, Edit waits for the text.
  promptLoading?: boolean;
  // Queued by AgentBus or another agent: shown in the queue, not editable.
  byOthers?: boolean;
  // What the record says it answers, when AgentBus queued it.
  origin?: TurnOrigin;
  // A Cancel or Edit of it while queued is on its way.
  cancelling?: 'cancel' | 'edit';
  // Why a Cancel or Edit did not take, in plain words or the API's.
  cancelError?: string;
}

// An asked session's title is cut to this many characters on its line; the
// whole title is on hover.
const ASKED_TITLE_MAX = 48;
// A title cut to ASKED_TITLE_MAX at a word's end, with an ellipsis.
export function shortTitle(t: string): string {
  if (t.length <= ASKED_TITLE_MAX) return t;
  const cut = clip(t, ASKED_TITLE_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > ASKED_TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

// How far off screen a turn's text is read ahead of it, in px.
const NEAR_PX = 800;
// Turns that come near the screen within this long are read in one batch.
export const NEAR_BATCH_MS = 50;
// How near the top of the turns held the view must come for the next older
// page to be read, in px: about a screen ahead, so it is there before the
// person reaches it.
const OLDER_PX = 1200;

// A queued message whose Cancel came after its turn started.
export const TOO_LATE = 'It had already started, so it was not cancelled.';

// One queued turn as the record lists it. prompt is read from the turn when
// the list has none (it carries facts only).
export interface QueuedRow {
  id: string;
  key?: string;
  agent?: string;
  ahead?: number;
  notBefore?: string;
  waitWhy?: string;
  retry?: boolean;
  prompt?: string;
  // Asked by AgentBus (a delivered result) or another agent, not the person:
  // it shows in the queue, and the person may not edit or cancel it.
  byOthers?: boolean;
  // Who the record says sent it: a result is AgentBus's own, as a retry is.
  origin?: TurnOrigin;
  // The id of its message: a turn that was given it shows it instead.
  message?: string;
}

// An update of a session's pending messages.
export type PendingUpdate = (list: Pending[]) => Pending[];

// How often a queued message's turn is read, while no stream is connected to say
// that it changed (data/listEvents.ts).
export const QUEUED_POLL_MS = 3000;

// Reads each id in turn. One that fails stops none of the others; the read as
// a whole then failed, so it is tried again.
async function eachOf(ids: string[], read: (id: string) => Promise<void>): Promise<void> {
  let failed: unknown;
  for (const id of ids) await read(id).catch((err) => (failed = err ?? new Error('failed')));
  if (failed !== undefined) throw failed;
}

// How long a message queued behind nothing waits before it says it waits for
// a runner (see liveStatus).
export { RUNNER_WAIT_MS };

// A key for one message: its turn carries it, so the message is matched to
// the turn that runs it.
export function messageKey(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `cockpit-msg-${rand}`;
}

// For a session that takes no more turns, from a service that gives no why
// (before 0.7.8).
export const NO_MORE_TURNS = `This ${SESSION} takes no more turns.`;

// The props of one turn in the conversation. Each is a plain value or one
// that keeps its identity while the person types, so TurnBlock renders a
// turn again only when something about that turn changed.
// The chat lists this many of a running turn's steps, the older ones folded.
const STEPS_SHOWN = 5;
const OUTPUT_LINES = 3;

// One step in the chat: what it did, how it went unless it went well, and what
// a command printed. A click shows the whole of it in the turn panel.
const Step: React.FC<{ card: ToolCard; running: boolean; onOpen: () => void }> = ({ card, running, onOpen }) => {
  const r = card.result;
  // A script has no target: its first line says what it did.
  const what = card.target || card.script?.trim().split('\n')[0];
  // The first sentence of why: what follows is advice to the agent.
  const how = !r ? (running ? 'running' : 'no result') : r.failed ? r.text + (r.why ? ` · ${r.why.split('. ')[0]}` : '') : '';
  const out = printed(card);
  const more = out.length - OUTPUT_LINES;
  const outId = useId();
  return (
    <li>
      <button
        type="button"
        className="m-step"
        aria-label={[card.label, what, how].filter(Boolean).join(' ')}
        aria-describedby={out.length > 0 ? outId : undefined}
        onClick={(e) => {
          e.stopPropagation();
          onOpen();
        }}
      >
        <span className="m-step-h">
          <span className="k">{card.label}</span>
          <code title={card.script ?? card.full ?? card.target}>{what}</code>
          {how && (
            <span className={`how ${r?.failed ? 'bad' : 'dim'}`} title={r?.why}>
              {how}
            </span>
          )}
        </span>
        {out.length > 0 && (
          <span className="out" id={outId} aria-hidden>
            {out.slice(0, OUTPUT_LINES).join('\n')}
            {more > 0 && `\n+${more} ${more === 1 ? 'line' : 'lines'}`}
          </span>
        )}
      </button>
    </li>
  );
};

interface TurnBlockProps {
  turn: Turn;
  // The first turn shown: every other turn has a separator above.
  first: boolean;
  // The selection mark's classes, or ''.
  mark: string;
  agents?: SavedAgent[];
  // Where a reply's file links point: the session and its folder.
  files: { folder?: string };
  // The turn's folder, given only when it is not the session's.
  folder?: string;
  // Whether the source streams (ConvoColumn's live is set).
  live: boolean;
  // The events a running turn's status is read from, and the clock for it.
  liveEvents?: CockpitEvent[];
  // What it shows it was given while it worked (notesIn).
  notes?: SteerNote[];
  now: number;
  // The person asked to stop it.
  stopping: boolean;
  onSelect: (turn: Turn) => void;
  onOpenError: (turn: Turn) => void;
  onOpenStep: (turn: Turn, eventId: string) => void;
  onOpenSession?: (sessionId: string) => void;
  onOpenTurn?: OpenTurn;
  onStopAsked?: (turn: string) => Promise<'stopping' | 'not-running'>;
  // Given only to the running turn the person can stop: its Stop, at the
  // right end of its status line.
  onStopTurn?: () => Promise<void>;
  // For a delivered answer: the ask it answers, when the cockpit has it.
  replyAsk?: string;
  // Tells the column which element shows the turn, for the scroll.
  register: (turn: string, el: HTMLDivElement | null) => void;
}

// One turn as the chat shows it: its header, prompt, replies and foot. What
// follows a turn (commands, refused messages) is the column's.
const TurnBlock = React.memo(function TurnBlock({
  turn,
  first,
  mark,
  agents,
  files,
  folder,
  live,
  liveEvents,
  notes,
  now,
  stopping,
  onSelect,
  onOpenError,
  onOpenStep,
  onOpenSession,
  onOpenTurn,
  onStopAsked,
  onStopTurn,
  replyAsk,
  register,
}: TurnBlockProps) {
  const detail = turn.detail;
  const calls = detail ? detail.modelCalls.length : turn.modelCalls;
  const lastCall = detail?.modelCalls[detail.modelCalls.length - 1];
  const model = detail ? lastCall?.requested.model : turn.model;
  // What AgentBus started the turn with, when it did.
  const notice = noticeOf(turn);
  const byAgentBus = turn.origin?.kind === 'result' || !!turn.retry;
  // turn.reply is the one source of the turn's text: App fills it
  // from the single turn (its whole reply) first, then the events,
  // then the list. Opening the turn must not fall back to the events'
  // partial text over the single turn's whole reply.
  const answer = turn.reply;
  const answerCut = !detail && turn.replyTruncated;
  const replayErrors = turnNotes(detail).replayErrors;
  // While the turn runs, one line stands where its reply will be:
  // it never grows. The reply replaces it once the last reply is in.
  const status = liveEvents && liveEvents.length > 0 ? liveStatus(liveEvents, now, turn.agent) : undefined;
  const showLive =
    live && turnAtWork(turn.state) && !(status && !status.running && answer) && !(status?.state === 'finishing' && answer);
  const replyIn = live && turnAtWork(turn.state) && !showLive;
  // The turn's steps, from its events. While it runs, the live line already
  // names a single open one, so an open step is listed only when there are several.
  const tools = useMemo(() => {
    const read = liveEvents ? turnDetail(liveEvents) : detail;
    return read ? toolGroups(read, turn.folder).flatMap((g) => g.tools) : [];
  }, [liveEvents, detail, turn.folder]);
  const openTools = tools.filter((t) => !t.result).length;
  const steps = showLive ? tools.filter((t) => t.result || openTools > 1) : tools;
  const earlier = steps.length - STEPS_SHOWN;
  const stepList = (cards: ToolCard[]) => (
    <ul className="m-steps" aria-label="Steps">
      {cards.map((card) => (
        <Step key={card.pair.requested.id} card={card} running={turnAtWork(turn.state)} onOpen={() => onOpenStep(turn, card.pair.requested.id)} />
      ))}
    </ul>
  );
  const fold = (label: string, cards: ToolCard[]) => (
    <details className="m-fold" onClick={(e) => e.stopPropagation()}>
      <summary>{label}</summary>
      {stepList(cards)}
    </details>
  );
  // The stream can have the next reply before the single-turn read catches
  // up. Keep the last recorded answer above the live step until that answer
  // is itself shown below. Event text can be shorter than the full reply.
  const answers = turn.answers ?? detail?.answers ?? [];
  const lastAnswer = answers.at(-1)?.text;
  const replyRecorded = lastAnswer === answer || (answers === detail?.answers && lastAnswer === detail.agentResponse);
  const showingLastAnswer = !showLive && answer && (!turnAtWork(turn.state) || replyRecorded);
  const earlierAnswers = showingLastAnswer ? answers.slice(0, -1) : answers;
  // The turn header's facts: the agent that ran the turn, the model
  // that made it (once, see turnHeadFacts), then its calls. A line
  // breaks between facts and between the parts of the agent's name,
  // never inside one.
  const head = turnHeadFacts(turnAgentName(turn, agents), model);
  const ranBy = agents?.find((a) => a.id === (turn.agentId ?? turn.agent));
  // The running turn's Stop, the same control as a Waiting on row's. It is
  // never beside Send: a second click after a steer lands on Send's spot,
  // which can never stop the turn. A click on it does not open the turn.
  const stopSlot = onStopTurn ? (
    <span className="wait-stop-slot" onClick={(e) => e.stopPropagation()}>
      <WaitStop onStop={onStopTurn} stopping={stopping} />
    </span>
  ) : null;
  const facts = [
    head.agent.length > 0 ? (
      <i className="tb-agent" title={ranBy && agentTip(ranBy)}>
        {head.agent.map((part, i) => (
          <React.Fragment key={i}>
            {i > 0 && <><span className="sep"> ·</span>{' '}</>}
            <span className="tb-fact">{part}</span>
          </React.Fragment>
        ))}
      </i>
    ) : null,
    head.model ? <i className="tb-model" title="The model this turn ran on">{head.model}</i> : null,
    calls !== undefined ? <i className="tb-calls">{calls} {calls === 1 ? 'model call' : 'model calls'}</i> : null,
  ].filter((x): x is React.ReactElement => x !== null);

  // What reached this turn while it worked, as the record holds it: a message,
  // with its sender and id, or a note of AgentBus's own.
  const noteBlock = (n: SteerNote, i: number) => (
    <div key={n.message ?? `note-${i}`} className="m-steer" data-message={n.message} data-kind={n.notice?.kind ?? (n.message ? undefined : 'note')}>
      {n.notice?.kind === 'result' ? (
        <ReplyCard agent={noticeAgent(n.notice) ?? AGENTBUS} text={n.text} files={files} onOpenTurn={onOpenTurn} />
      ) : n.notice?.kind === 'command result' ? (
        <CommandCard text={n.text} />
      ) : n.notice || !n.message ? (
        <>
          <div className="m-origin">{sentWords(n.notice ?? null)}</div>
          <Delivered>{n.text}</Delivered>
        </>
      ) : (
        <>
          <div className="m-origin">
            Steer from <b>{senderName(n.from, agents)}</b>
            <span className="sep"> · </span>message <code>{n.message}</code>
          </div>
          <div className={`m-user${fromPerson(n.from) ? '' : ' from-agent'}`}>
            <div dir="auto" className="bubble">{n.text}</div>
          </div>
        </>
      )}
    </div>
  );
  const answerBlock = (a: Answer, i: number) => (
    <React.Fragment key={`answer-${i}`}>
      <div className="m-agent md-reply earlier">
        <Markdown text={a.text} files={files} />
        {/* An earlier reply is markdown too; copy its own source. */}
        {!turn.replyTruncated && (
          <div className="m-copy-row">
            <CopyButton text={a.text} copiedLabel="Copied" />
          </div>
        )}
      </div>
      <div className="tb-foot">
        <span className="tb-stat">
          <time dateTime={a.time} title={new Date(a.time).toLocaleString()}>
            {formatWhen(a.time)}
          </time>
        </span>
      </div>
    </React.Fragment>
  );
  // Each note where it was given: after the answers the turn had by then.
  const given = (notes ?? []).map((n, i) => ({ at: Date.parse(n.time), el: noteBlock(n, i) }));
  const during = [
    ...earlierAnswers.flatMap((a, i) => {
      const before = given.findIndex((n) => !(n.at <= Date.parse(a.time)));
      return [...given.splice(0, before < 0 ? given.length : before).map((n) => n.el), answerBlock(a, i)];
    }),
    ...given.map((n) => n.el),
  ];

  // A turn of the shell agent (a "!" line) reads as a command: its
  // line, its state, and once it ended how, with its output.
  if (turn.agent === SHELL_HARNESS) {
    return (
      <>
        {!first && <div className="tsep" />}
        <div
          className="cmd-turn"
          data-turn={turn.id}
          ref={(el) => register(turn.id, el)}
        >
          <CommandLine c={turnCommand(turn)} onStop={onStopAsked} />
        </div>
      </>
    );
  }

  return (
    <>
      {!first && <div className="tsep" />}
      <div
        className={`tb pick ${mark}`}
        ref={(el) => register(turn.id, el)}
        onClick={(e) => {
          // A click that ends a text selection in this turn is the
          // person copying, not opening the turn. So is the second
          // or third click of a double or triple click.
          if (e.detail > 1 || selectsText(e.currentTarget)) return;
          onSelect(turn);
        }}
      >
        <div className="tb-h">
          <b>Turn {turn.turnNumber}</b>
          {facts.length > 0 && (
            <>
              {' '}
              <span>
                {facts.map((x, i) => (
                  <React.Fragment key={i}>
                    {i > 0 && <><span className="sep"> ·</span>{' '}</>}
                    {x}
                  </React.Fragment>
                ))}
              </span>
            </>
          )}
        </div>
        {isCommandResult(turn, notice) ? (
          <CommandCard text={notice?.body ?? turn.prompt} session={turn.origin!.session} turn={turn.origin!.turn} cut={turn.promptTruncated} onOpenSession={onOpenSession} onOpenTurn={onOpenTurn} />
        ) : isReplyCard(turn) ? (
          <ReplyCard
            agent={resultAgent(turn.origin!.agent, notice, agents)}
            text={notice?.body ?? turn.prompt}
            files={files}
            replyTo={turn.origin!.replyTo}
            ask={replyAsk}
            session={turn.origin!.session}
            turn={turn.origin!.turn}
            cut={turn.promptTruncated}
            onOpenSession={onOpenSession}
            onOpenTurn={onOpenTurn}
          />
        ) : (
          <>
            <OriginLine turn={turn} notice={notice} agents={agents} onOpenSession={onOpenSession} />
            {byAgentBus ? (
              <Delivered>
                {notice?.body ?? turn.prompt}
                {turn.promptTruncated ? '…' : ''}
              </Delivered>
            ) : (
              <div className={`m-user${turn.origin ? ' from-agent' : ''}`}>
                <div dir="auto" className="bubble">
                  {turn.prompt}
                  {turn.promptTruncated ? '…' : ''}
                </div>
              </div>
            )}
          </>
        )}

        {during}

        {showLive ? (
          <>
            {earlier > 0 && fold(`${earlier} earlier ${earlier === 1 ? 'step' : 'steps'}`, steps.slice(0, earlier))}
            {/* There before the first step, so a screen reader hears each one added. */}
            <div aria-live="polite">{steps.length > 0 && stepList(steps.slice(-STEPS_SHOWN))}</div>
          </>
        ) : (
          steps.length > 0 && fold(`${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`, steps)
        )}

        {showLive && (
          <div className="m-live">
            {status ? (
              <LiveLine status={status} />
            ) : (
              <span className="live-line run">
                <i className="spin run-spin" aria-hidden />
                <span className="live-text">{STATE.working}</span>
              </span>
            )}
            {/* Stop sits at the right end of the status line. */}
            {stopSlot}
          </div>
        )}

        {answer && !showLive && (
          <div className={`m-agent md-reply${detail ? '' : ' preview'}`}>
            {/* The agent's reply is markdown, shown formatted. The turn panel keeps it raw. */}
            <Markdown text={answer} cut={answerCut} files={files} />
            {/* Copy the reply's markdown source, not the rendered HTML. Below
                the reply, so it never covers a fenced block's copy button;
                hidden while the reply is only the recorded preview. */}
            {!turn.replyTruncated && (
              <div className="m-copy-row">
                <CopyButton text={answer} copiedLabel="Copied" />
              </div>
            )}
          </div>
        )}

        {replayErrors.map((msg, i) => (
          <Notice key={i} kind="error" className="turn-error">
            The earlier turns could not be replayed: {msg}
          </Notice>
        ))}

        <div className="tb-foot">
          {replyIn && !stopping && status?.running && status.state === 'finishing' ? (
            // The reply is in and the turn waits on something (a
            // background command, the agent's exit): the same line
            // the session card shows, in full, with its time.
            <LiveLine status={status} className="tb-live" />
          ) : (turn.state !== 'completed' || turn.stopped) && !(showLive && !stopping) && (
            hasError(turn) ? (
              // One line, cut to fit; the panel has the whole text.
              <Button
                kind="link"
                className="tb-state err-line"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenError(turn);
                }}
              >
                {stateLabel(turn)}
                {turn.error && ` · ${turn.error}`}
              </Button>
            ) : (
              <span className={`tb-state ${turnStateClass(turn)}`}>
                {turnAtWork(turn.state) && stopping ? STATE.stopping : replyIn ? STATE.finishing : stateLabel(turn)}
              </span>
            )
          )}
          {/* No live line yet (its events have not come): Stop sits by the
              foot's state instead. */}
          {!showLive && stopSlot}
          <span className="tb-stat">
            {folder ? (
              <>
                <code className="tb-folder">{folder}</code> ·{' '}
              </>
            ) : null}
            {formatWhen(turn.endedAt) ? (
              <>
                <time dateTime={turn.endedAt} title={new Date(turn.endedAt!).toLocaleString()}>
                  {formatWhen(turn.endedAt)}
                </time>{' '}
                ·{' '}
              </>
            ) : null}
            {turn.durationMs !== undefined ? `${formatDuration(turn.durationMs)} · ` : ''}
            {formatTokens(turn.usage)} tokens
            {formatCost(turn.costUsd) ? (
              <>
                {' '}· <Cost usd={turn.costUsd} complete={turn.costComplete} />
              </>
            ) : null}
          </span>
        </div>
      </div>
    </>
  );
});

export const ConvoColumn: React.FC<ConvoColumnProps> = ({
  session,
  selectedTurn,
  onSelectTurn,
  onOpenError,
  onOpenStep,
  level = 'turn',
  panelOpen = true,
  agentName,
  resumable,
  open,
  agentRemoved,
  onSend,
  getMessage,
  notes,
  onDelivered,
  feed,
  sessionOf,
  onStop,
  onCancelQueued,
  onNearTurns,
  older,
  onLoadOlder,
  focusOnOpen,
  onStopAsked,
  stopping,
  live,
  prefill,
  onPrefillTaken,
  savedDraft,
  again: keptAgain,
  offers,
  onDraftChange,
  onTextBack,
  agents,
  agentStatus,
  defaultAgent,
  state,
  replyFacts,
  waits,
  onOpenSession,
  onOpenTurn,
  unopened,
  onUnopenedSeen,
  queuedTurn,
  keyed,
  pending: keptPending,
  onPending,
  queuedTurns,
  onRename,
  commands,
  onBack,
  archived,
  onArchiveSession,
  archive,
  goesWith,
  listsEvery,
  machineName = (id) => id,
  onExport,
  hidden = false,
}) => {
  // A turn's folder is shown when it is not the session's: by name when the
  // service lists its reference.
  const folders = useFolders();
  const sessionFolder = folderLabel(session.folder, sessionFolderRef(session), folders);
  const place = placeOf(session);
  const where = sessionWhere(place, sessionFolder, session.runner && machineName(session.runner));
  const turnFolder = (t: Turn) => (place === 'none' ? undefined : folderLabel(t.folder, t.folderRef, folders));
  const [draft, setDraft] = useState(savedDraft ?? '');
  const [ownAgain] = useState(() => new Map<string, Again>());
  const again = keptAgain ?? ownAgain;
  useEffect(() => {
    if (draft === '') again.delete(session.id);
    onDraftChange?.(session.id, draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, session.id]);
  // The header's name is being edited.
  const [renaming, setRenaming] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Events read so far while an export pages through the record.
  const [exported, setExported] = useState(0);
  // Why the last Export or Archive did not take.
  const [actError, setActError] = useState<string | null>(null);
  // The running export's controller: Cancel aborts it, and so does leaving
  // the session or, on a narrow screen, its column, so a long read never keeps
  // going for a session not shown.
  const exportAbort = useRef<AbortController | null>(null);
  useEffect(() => () => exportAbort.current?.abort(), [session.id]);
  useEffect(() => {
    if (hidden) exportAbort.current?.abort();
  }, [hidden]);
  const [archiving, setArchiving] = useState(false);
  // The confirm: open, with whether the key lists every session.
  const [askArchive, setAskArchive] = useState<{ every: boolean } | null>(null);
  // An archive asks once first; Unarchive is a direct toggle.
  const doArchive = async () => {
    if (!onArchiveSession || archiving) return;
    setArchiving(true);
    setActError(null);
    try {
      if (archived) await onArchiveSession(session.id, false);
      else setAskArchive({ every: (await listsEvery?.()) ?? true });
    } catch (err) {
      setActError((err as Error).message);
    } finally {
      setArchiving(false);
    }
  };
  const doExport = async () => {
    if (!onExport || exporting) return;
    const ctl = new AbortController();
    exportAbort.current = ctl;
    setExporting(true);
    setExported(0);
    setActError(null);
    try {
      await onExport(session.id, { signal: ctl.signal, onProgress: setExported });
    } catch (err) {
      // A cancel is the person's choice, not a failure: nothing to report.
      if (!ctl.signal.aborted) setActError(`Export failed: ${(err as Error).message}`);
    } finally {
      if (exportAbort.current === ctl) exportAbort.current = null;
      setExporting(false);
    }
  };
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The scroll container of the chat (#c-msgs) and the content inside it
  // (.c-in). The view follows the end of a streaming turn and repositions when
  // it ends; the rules are in utils/autoscroll.
  const msgsRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Whether the view still follows the end. A scroll up by the person turns it
  // off; a scroll back to the end turns it on. The code's own scrolls to the
  // end land at the end, so they keep it on.
  const followRef = useRef(true);
  // Whether the newest message is out of view, so the jump-to-end button shows.
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  const readEnd = () => {
    const el = msgsRef.current;
    if (el) setAwayFromEnd(!followsEnd(el));
  };
  // Each turn's block, by turn id, so a turn that just ended can be brought to
  // the top of the view.
  const turnEls = useRef(new Map<string, HTMLDivElement>());
  const registerTurn = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) turnEls.current.set(id, el);
    else turnEls.current.delete(id);
  }, []);
  // Where a reply's file links point, one object while the session is the same.
  // With no folder they are in its scratch, which only its turns name.
  const base = place === 'none' ? session.turnsList.find((t) => t.folder)?.folder : session.folder;
  const files = useMemo(() => ({ folder: base }), [base]);
  // The turns' callbacks, each one function for the column's life. The
  // caller may pass new ones on each of its renders; these call the latest,
  // so a caller's render that leaves the turns as they were renders none of
  // them again. One the caller does not give stays absent.
  const latest = useRef({ onSelectTurn, onOpenError, onOpenStep, onOpenSession, onOpenTurn, onStopAsked });
  latest.current = { onSelectTurn, onOpenError, onOpenStep, onOpenSession, onOpenTurn, onStopAsked };
  const selectTurn = useCallback((t: Turn) => latest.current.onSelectTurn(t), []);
  const openError = useCallback((t: Turn) => (latest.current.onOpenError ?? latest.current.onSelectTurn)(t), []);
  const openStep = useCallback((t: Turn, id: string) => (latest.current.onOpenStep ? latest.current.onOpenStep(t, id) : latest.current.onSelectTurn(t)), []);
  const openSessionOf = useCallback((id: string) => latest.current.onOpenSession?.(id), []);
  const openTurnOf = useCallback<OpenTurn>((s, t, e) => latest.current.onOpenTurn?.(s, t, e) ?? Promise.resolve(false), []);
  const stopAsked = useCallback(
    (id: string) => (latest.current.onStopAsked ? latest.current.onStopAsked(id) : Promise.resolve('not-running' as const)),
    []
  );
  // The running turn's Stop: one function for the column's life, calling the
  // latest stop (set below, once it is defined).
  const stopRef = useRef<() => Promise<void>>(async () => {});
  const stopLast = useCallback(() => stopRef.current(), []);
  const scrollToEnd = () => {
    const el = msgsRef.current;
    if (!el) return;
    el.scrollTop = endTop(el);
    setAwayFromEnd(false);
  };
  // Bring a turn's reply to the top of the view, its start first. Falls back to
  // the whole turn block when the reply is not on screen (an error, no reply).
  // The move is instant on purpose: an animation up from the end would, for its
  // first stretch, still read as being at the end, and a content growth caught
  // mid-animation would pin the view back to the bottom.
  const scrollReplyToTop = (turnId: string) => {
    const el = msgsRef.current;
    const turnEl = turnEls.current.get(turnId);
    if (!el || !turnEl) return;
    // The newest answer: a turn that answered more than once has earlier ones above it.
    const replies = turnEl.querySelectorAll<HTMLElement>('.m-agent');
    const reply = replies[replies.length - 1] ?? turnEl;
    const replyTop = el.scrollTop + (reply.getBoundingClientRect().top - el.getBoundingClientRect().top);
    el.scrollTop = replyStartTop(replyTop, el);
  };

  // The session's older turns, read a page at a time as the person scrolls up.
  // While a page is read, the first turn held is the anchor: where it sits in
  // the view is noted (again on every scroll meanwhile), and once the older
  // turns go in above it the view is moved by as much as they pushed it down,
  // so what the person reads stays still. A browser that anchors the scroll
  // itself has already done so, and the move is then nothing.
  const turnsHeld = session.turnsList;
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadingOlderRef = useRef(false);
  const anchorRef = useRef<{ id: string; top: number } | null>(null);
  const topInView = (id: string): number | null => {
    const el = msgsRef.current;
    const turnEl = turnEls.current.get(id);
    return el && turnEl ? turnEl.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
  };
  const noteAnchor = () => {
    const id = turnsHeld[0]?.id;
    const top = id ? topInView(id) : null;
    anchorRef.current = id && top !== null ? { id, top } : null;
  };
  const loadOlder = () => {
    if (!older || !onLoadOlder || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    noteAnchor();
    onLoadOlder().finally(() => {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    });
  };
  const firstHeld = turnsHeld[0]?.id;
  useLayoutEffect(() => {
    const a = anchorRef.current;
    const el = msgsRef.current;
    if (!a || !el || a.id === firstHeld) return;
    anchorRef.current = null;
    const top = topInView(a.id);
    if (top !== null && top !== a.top) el.scrollTop += top - a.top;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstHeld]);
  // Turns too short to scroll give the person nothing to scroll up with:
  // read the next page at once. (A view with no height, as in a test, never
  // reads one by itself.)
  useEffect(() => {
    const el = msgsRef.current;
    if (!el || !older || el.clientHeight === 0) return;
    if (el.scrollHeight <= el.clientHeight) loadOlder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [older, firstHeld]);

  // The person scrolled: follow the end again only once they are back at it.
  const onMsgsScroll = () => {
    const el = msgsRef.current;
    if (!el) return;
    // Near the top of the turns held: read the next older page.
    if (loadingOlderRef.current) noteAnchor();
    else if (older && el.clientHeight > 0 && el.scrollTop < OLDER_PX) loadOlder();
    followRef.current = followsEnd(el);
    setAwayFromEnd(!followRef.current);
    // The conversation never scrolls sideways: wide things scroll in their own
    // box. A browser can still shift it (a scrollIntoView, a text selection
    // dragged past the edge), so a sideways offset is put back at once.
    if (el.scrollLeft !== 0) el.scrollLeft = 0;
  };
  // The person asked for the newest message: go there and follow it again.
  const jumpToEnd = () => {
    followRef.current = true;
    scrollToEnd();
  };

  // While a turn runs, the content grows (a live line arrives, a queued message
  // is added, the reply lands); keep the end in view each time, unless the
  // person has scrolled up. It sticks only while a turn runs, so a height change
  // after the turn ended — a reply preview expanding to the full reply when the
  // turn is opened, an image loading — does not pull the view to the bottom.
  useEffect(() => {
    const el = msgsRef.current;
    const content = contentRef.current;
    if (!el || !content || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (followRef.current && runningNowRef.current !== null) el.scrollTop = endTop(el);
      readEnd();
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, []);

  // Sending scrolls the session to its newest message, the one just sent, and
  // starts following the end again.
  const [sentTick, setSentTick] = useState(0);
  useLayoutEffect(() => {
    if (!sentTick) return;
    followRef.current = true;
    scrollToEnd();
  }, [sentTick]);
  // The follow and reposition transitions, keyed on the newest turn's running
  // state, are further down: that state is read with the turns.

  // The message box grows with its text, wrapped lines too, up to its CSS
  // max-height (about ten lines), and then scrolls inside.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    // A width change rewraps the text.
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [draft]);
  // A passive effect, so it runs after a closing dialog gives the focus back.
  useEffect(() => {
    if (focusOnOpen) inputRef.current?.focus();
  }, [focusOnOpen]);
  useEffect(() => {
    if (!prefill || prefill.session !== session.id) return;
    setDraft(prefill.text);
    onPrefillTaken?.();
    inputRef.current?.focus();
  }, [prefill, session.id]);
  // Messages sent that are not yet turns on screen, oldest first.
  const [localPending, setLocalPending] = useState<Pending[]>([]);
  const pending = keptPending ?? localPending;
  const setPending = onPending ?? setLocalPending;
  const setPendingRef = useRef(setPending);
  setPendingRef.current = setPending;
  const [sendError, setSendError] = useState<string | null>(null);
  // The record's queued turns, as pending rows. The browser's own message for
  // a turn shows at once and is the same row as the record's turn: it keeps
  // its place and takes the record's place in line. Cancel and Edit state of
  // a row that is only the record's is kept here, by turn.
  const [recordUi, setRecordUi] = useState<Record<string, { cancelling?: 'cancel' | 'edit'; cancelError?: string; gone?: boolean }>>({});
  // How many turns the session has: the newest one's number. turnsList may
  // hold only the newest pages, so its length is not the count. A message
  // keeps the count it was sent at (turnsAtSend).
  const turnCount = turnTotal(session.turnsList);
  // The messages the turns on screen show, each inside the turn that took it.
  // notesIn is what each draws: a command, or a turn that never ran, draws none.
  const notesIn = (t: Turn) => (t.agent === SHELL_HARNESS || neverStarted(t) ? undefined : notes?.[t.id]);
  const taken = new Set(session.turnsList.flatMap((t) => notesIn(t)?.map((n) => n.message) ?? []));
  const inTurn = (p: { message?: string }) => !!p.message && taken.has(p.message);
  const recordRows: Pending[] = [];
  const ownTurn = new Set(pending.flatMap((p) => (p.turn ? [p.turn] : [])));
  const ownKey = new Set(pending.map((p) => p.key));
  for (const q of queuedTurns ?? []) {
    if (inTurn(q) || ownTurn.has(q.id) || (q.key && ownKey.has(q.key)) || session.turnsList.some((t) => t.id === q.id) || recordUi[q.id]?.gone) continue;
    recordRows.push({
      key: `turn:${q.id}`,
      prompt: q.prompt ?? '',
      promptLoading: q.prompt === undefined,
      turnsAtSend: turnCount,
      state: 'submitted',
      ahead: q.ahead,
      notBefore: q.notBefore,
      waitWhy: q.waitWhy,
      retry: q.retry,
      turn: q.id,
      agent: q.agent,
      fromRecord: true,
      byOthers: q.byOthers,
      origin: q.origin,
      cancelling: recordUi[q.id]?.cancelling,
      cancelError: recordUi[q.id]?.cancelError,
    });
  }
  const queuedById = new Map((queuedTurns ?? []).map((q) => [q.id, q]));
  // A message the browser marked failed (the service took it but its answer
  // did not come back) that the record lists as queued by its key is that
  // queued turn: it shows as queued, with the turn's id and place in line,
  // and keeps its own prompt. Cancel works on it; sending it again would not.
  const queuedByKey = new Map((queuedTurns ?? []).flatMap((q) => (q.key ? [[q.key, q] as const] : [])));
  // One queue, in the record's order (asked time, as the turn list gives it):
  // each queued turn once, whoever asked for it. The person's own message for a
  // turn is the same row, kept as the browser holds it. A message the record
  // does not list yet (just sent, or failed) goes at the end.
  const asOwn = (p: Pending): Pending => {
    const q = p.state === 'failed' && !p.turn ? queuedByKey.get(p.key) : undefined;
    if (q && !session.turnsList.some((t) => t.id === q.id)) return { ...p, state: 'submitted', turn: q.id, ahead: q.ahead, notBefore: q.notBefore, waitWhy: q.waitWhy, retry: q.retry, error: undefined, queuedAt: undefined };
    const listed = p.state === 'submitted' && p.turn ? queuedById.get(p.turn) : undefined;
    return listed ? { ...p, ahead: listed.ahead, notBefore: listed.notBefore, waitWhy: listed.waitWhy, retry: listed.retry } : p;
  };
  const ownByTurn = new Map<string, Pending>();
  for (const p of pending) {
    const m = asOwn(p);
    if (m.turn && queuedById.has(m.turn)) ownByTurn.set(m.turn, m);
    else if (p.state !== 'failed' || !p.turn) {
      const q = (queuedTurns ?? []).find((x) => x.key && x.key === p.key);
      if (q) ownByTurn.set(q.id, m);
    }
  }
  const recordById = new Map(recordRows.map((r) => [r.turn!, r]));
  const inQueue = new Set<Pending>();
  const queueOrder: Pending[] = [];
  for (const q of queuedTurns ?? []) {
    const row = ownByTurn.get(q.id) ?? recordById.get(q.id);
    if (row && !inQueue.has(row)) {
      inQueue.add(row);
      queueOrder.push(row);
    }
  }
  const shownPending = [...queueOrder, ...pending.map(asOwn).filter((p) => ![...ownByTurn.values()].some((o) => o.key === p.key))].filter((p) => !inTurn(p));

  // A pending copy goes once its turn is listed: the turn that carries its
  // key, or, from a source that keeps no keys, any turn newer than the send.
  // A failed one stays, with Retry and Edit, until the person acts on it.
  const keys = session.turnsList.map((t) => t.key).filter(Boolean).join('\n');
  const turnIds = session.turnsList.map((t) => t.id).join('\n');
  const settled = pending.filter(inTurn).map((p) => p.key).join('\n');
  useEffect(() => {
    const listed = new Set(session.turnsList.map((t) => t.key).filter(Boolean));
    const ids = new Set(session.turnsList.map((t) => t.id));
    setPending((list) => {
      // A message whose own turn is listed goes in any state: a failed copy
      // whose request did get through is not left beside its turn. Its turn is
      // known by its key, or by the id the service answered with.
      const next = list.filter((p) =>
        // The turn that took it shows it.
        inTurn(p)
          ? false
          : p.turn && ids.has(p.turn)
            ? false
            : keyed
              ? !listed.has(p.key)
              : // One still offered to the working turn waits for its poll to say
                // whether it was delivered or runs; a newer turn is not it.
                p.state === 'failed' || p.state === 'pending' || turnCount <= p.turnsAtSend
      );
      return next.length === list.length ? list : next;
    });
  }, [turnCount, keys, keyed, turnIds, settled]);

  // The events a running turn's status is read from: its loaded events, or
  // the stream's copy of the session's latest turn.
  const liveEventsOf = (turn: Turn) =>
    live === undefined || !turnAtWork(turn.state) ? undefined : turn.detail?.events ?? (live?.turn === turn.id ? live.events : undefined);
  const anyRunning = live !== undefined && session.turnsList.some((t) => turnAtWork(t.state));
  const now = useNow(
    anyRunning ||
      (waits ?? []).length > 0 ||
      shownPending.some((p) => p.state === 'submitted' && (!p.ahead || p.notBefore))
  );

  const lastTurn = session.turnsList[session.turnsList.length - 1];
  const lastState = lastTurn?.state;
  // The scroll is driven by one signal only: the id of the turn that is running,
  // or null. The turn list is authoritative and a turn never returns to running
  // once it ends, so a start and an end are read cleanly from it. Turns run one
  // at a time, so there is at most one; it is found by state, not taken as the
  // last turn, since a queued turn can sit after the running one. The reply
  // text, the live status and whether `live` is set are all deliberately left
  // out — each flickers within a turn (an intermediate call returns text, a tool
  // follows it, the stream resets and repopulates), and reading a scroll off any
  // of them moved the view mid-turn.
  const runningId = session.turnsList.find((t) => turnAtWork(t.state))?.id ?? null;
  const prevRunningRef = useRef<string | null>(runningId);
  // The observer reads this: it follows the end only while a turn runs, so a
  // reply that grows after its turn ended (a preview expanding to the full
  // reply when the turn is opened, an image loading) is never pinned down. The
  // layout effects below keep it in step before any observer callback fires.
  const runningNowRef = useRef<string | null>(runningId);

  // A switch to another session shows its latest message and follows its end.
  useLayoutEffect(() => {
    followRef.current = true;
    scrollToEnd();
    // Adopt the new session's running turn without treating it as a start or an
    // end: the transitions below are within one shown session.
    runningNowRef.current = runningId;
    prevRunningRef.current = runningId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id]);

  // A turn that starts (Send, a switch to a running session, Ask's Allow)
  // follows its end. A turn that ends brings its reply's start to the top —
  // but only if the person was still at the end; if they had scrolled up to
  // read, they are left where they are. A layout effect, so it runs before the
  // content observer's callback for the same frame.
  useLayoutEffect(() => {
    const prev = prevRunningRef.current;
    if (runningId && runningId !== prev) {
      followRef.current = true;
      scrollToEnd();
    } else if (!runningId && prev && followRef.current) {
      scrollReplyToTop(prev);
    }
    runningNowRef.current = runningId;
    prevRunningRef.current = runningId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningId]);

  // A message sent while a turn runs is queued behind it, so a running turn
  // never blocks Send. Nor does a session that says why it takes no more turns:
  // a command may still run there, and the service answers the rest. One the
  // service cannot continue, with no why, does.
  const active = shownPending.filter((p) => p.state !== 'failed').length;
  const turnRunning = active > 0 || turnAtWork(lastState) || !!open;
  const mayGoOn = turnRunning || !!resumable;
  const canSend = !!onSend && (mayGoOn || !!agentRemoved || !!session.why);
  const footLine = session.why || (agentRemoved || !mayGoOn ? NO_MORE_TURNS : undefined);
  // Stop shows on the running turn whenever it can be stopped, whatever its
  // status line says (starting, working, waiting on a background command or
  // on its asks, no live events yet). One condition:
  // the turn is at work and a run started it (it names its agent: the
  // service refuses any other). It is the running turn, not the last one: a
  // queued message's turn can sit after it, and has its own Cancel.
  const stopTarget = session.turnsList.find((t) => turnAtWork(t.state));
  const lastStopping = !!stopTarget && !!stopping?.has(stopTarget.id);
  // While the last turn runs, Stop shows on its status line. Send reads
  // Queue when the message will wait behind the running turn, or Send where
  // it goes to that turn as a note (steer, below).
  const busy = active > 0 || turnAtWork(lastState);
  const canStop = !!onStop && !!stopTarget?.agent;

  const stop = async () => {
    if (!stopTarget || lastStopping) return;
    setSendError(null);
    try {
      await onStop!(stopTarget);
    } catch (err) {
      setSendError((err as Error).message);
    }
  };
  stopRef.current = stop;

  // The breadcrumb's parts (data/breadcrumb.ts), walked once per change of
  // the session or the list it is read from; never a request.
  const crumbs = useMemo(
    () => (sessionOf ? breadcrumb({ id: session.id, title: session.title, origin: session.origin }, sessionOf) : []),
    [session.id, session.title, session.origin, sessionOf]
  );
  // The session's own agent, from its row (data/sessionAgent.ts). A message
  // names the agent only while the session has none yet.
  const { id: own, harness: rowHarness } = sessionAgent(session);
  const ownAgent = own || defaultAgent || '';
  const firstMessageAgent = own === '' ? defaultAgent || undefined : undefined;
  // An old recorded file names the harness alone.
  const headAgent = ownAgent || rowHarness;
  const ownSaved = agents?.find((a) => a.id === ownAgent);
  const nextName = ownSaved?.name;

  // Steer (data/steer.ts): the service gives a message to the running turn
  // as a note when that turn runs on the session's agent, and the cockpit
  // sends as always. The button says which: Send when it steers, Queue when
  // it will wait. A "!" line, a running command, or agy queues; agy says why.
  const runningTurn = session.turnsList.find((t) => turnAtWork(t.state));
  // The harness a message to this session runs on, to name it in a why line.
  const ownHarness = ownSaved?.harness ?? runningTurn?.agent;
  const steer = steerOf({
    running: runningTurn,
    agent: ownAgent,
    command: bangLine(draft) !== null,
    text: draft,
  });
  const sendLabel = busy && !steer.steer ? 'Queue' : 'Send';
  const noSteer = draft.trim() !== '' ? steer.why : undefined;

  // Sends one message. A failed one stays on screen with the API's words
  // and Edit, which puts it back in the box to send anew, so no prompt is
  // lost. There is no automatic retry: a request whose answer was lost may
  // have run, and only the person can tell.
  //
  // A session has one agent (0.6.14): its messages run on it. A new
  // session's first message names the agent it was started on. The service
  // reads that agent as it is now; one removed since is refused in the
  // service's words, shown on the message.
  //
  // A message that starts with "!" is a command line: the rest runs as a turn
  // of the shell agent in this session, in its workspace, queued behind its
  // turns like any message. It needs no agent picked. The message keeps its
  // "!", so Edit puts it back as it was typed.
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = draft;
    const line = bangLine(prompt);
    if (!canSend || prompt.trim() === '') return;
    // The same text again is the same message, as it was sent: its key makes
    // the service answer for the turn it started, if it did. Edited, it is new.
    const kept = again.get(session.id);
    const same = kept?.prompt === prompt ? kept : undefined;
    again.delete(session.id);
    const p: Pending = {
      key: same?.key ?? messageKey(),
      prompt,
      turnsAtSend: turnCount,
      state: 'sending',
      agent: same ? same.agent : line !== null ? SHELL_HARNESS : firstMessageAgent,
    };
    setPending((list) => [...list, p]);
    setSendError(null);
    setDraft('');
    setSentTick((n) => n + 1);
    const set = (patch: Partial<Pending>) => setPending((list) => list.map((x) => (x.key === p.key ? { ...x, ...patch } : x)));
    try {
      const started = await onSend!(line ?? p.prompt, p.agent, p.key);
      const sent = started ? started.sent : undefined;
      if (started && sent?.pending) set({ state: 'pending', turn: started.turn, message: sent.message, steer: sent.steer });
      else if (started && started.state === 'submitted') set({ state: 'submitted', ahead: started.ahead, turn: started.turn, queuedAt: steadyNow(), message: sent?.message, steer: sent?.steer });
      else set({ state: 'accepted', turn: started ? started.turn : undefined, message: sent?.message });
    } catch (err) {
      set({
        state: 'failed',
        failure: sendFailure(err),
        error: refusalText((err as Error).message, p.agent ?? ownAgent, nextName),
      });
    }
  };
  // A refused message leaves the screen when it is dismissed.
  const dismiss = (p: Pending) => setPending((list) => list.filter((x) => x.key !== p.key));
  // Back to the box: the failed message leaves the list, its text goes
  // after whatever is typed there.
  const takeBack = (p: Pending) => {
    setPending((list) => list.filter((x) => x.key !== p.key));
    if (draft.trim() === '' && p.failure?.sameKey) again.set(session.id, { key: p.key, prompt: p.prompt, agent: p.agent, maybe: p.failure.maybe });
    setDraft((d) => (d.trim() === '' ? p.prompt : `${d}\n${p.prompt}`));
    inputRef.current?.focus();
  };

  // Cancel or Edit a message still queued: its turn is stopped before it
  // starts. Cancel drops it; Edit then puts its text back in the box, to
  // send again as a new turn. A turn that started first is
  // not stopped: its message stays, and says so.
  // The column has left the screen: what comes back goes to the session's box.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => void (left.current = true);
  }, []);
  const withdraw = async (p: Pending, how: 'cancel' | 'edit') => {
    if (!onCancelQueued || !p.turn || p.cancelling) return;
    if (how === 'edit' && p.promptLoading) return;
    const turn = p.turn;
    const set = (patch: Partial<Pending>) =>
      p.fromRecord
        ? setRecordUi((m) => ({ ...m, [turn]: { ...m[turn], cancelling: patch.cancelling, cancelError: patch.cancelError } }))
        : setPending((list) => list.map((x) => (x.key === p.key ? { ...x, ...patch } : x)));
    set({ cancelling: how, cancelError: undefined });
    try {
      const r = await onCancelQueued(p.turn);
      if (r === 'not-running') {
        set({ cancelling: undefined, cancelError: TOO_LATE });
        return;
      }
      if (p.fromRecord) setRecordUi((m) => ({ ...m, [turn]: { gone: true } }));
      else setPending((list) => list.filter((x) => x.key !== p.key));
      if (how === 'edit') {
        const text = editText(p);
        if (left.current) return onTextBack?.(session.id, text);
        setDraft((d) => (d.trim() === '' ? text : `${d}\n${text}`));
        inputRef.current?.focus();
      }
    } catch (err) {
      set({ cancelling: undefined, cancelError: (err as Error).message });
    }
  };

  // A queued message whose turn ends without starting (refused, stopped)
  // shows as failed, with why.
  const sessionId = session.id;
  const waiting = pending.filter((p) => p.state === 'submitted' && p.turn).map((p) => p.turn!).join(',');
  const readWaiting = useMemo(
    () =>
      !queuedTurn || waiting === ''
        ? undefined
        : (wanted: () => boolean) =>
            eachOf(waiting.split(','), async (turn) => {
              const st = await queuedTurn(sessionId, turn);
              if (wanted() && st.ended && st.failed)
                setPendingRef.current((list) => list.map((x) => (x.turn === turn && x.state === 'submitted' ? { ...x, state: 'failed', error: st.why } : x)));
            }),
    [waiting, queuedTurn, sessionId]
  );
  useListRead(feed, 'sent', readWaiting, QUEUED_POLL_MS, false);

  // A message offered to the running turn as a note (steer): read where it
  // stands until it is delivered or has to run. Delivered: the notes of the turn
  // that got it are read, and it stays here until that turn shows it. Ran: it
  // waits as any queued message, and gives way to its turn once the list has it.
  const offered = pending.filter((p) => p.state === 'pending' && p.message).map((p) => p.message!).join(',');
  // How often each was said to be delivered: after READ_TRIES, only its turn's
  // notes tell.
  const told = useRef(new Map<string, number>());
  const readOffered = useMemo(
    () =>
      !getMessage || offered === ''
        ? undefined
        : (wanted: () => boolean) =>
            eachOf(offered.split(','), async (message) => {
              const tries = told.current.get(message) ?? 0;
              if (tries >= READ_TRIES) return;
              const m = await getMessage(sessionId, message);
              if (!wanted() || !m || m.state === 'pending') return;
              if (m.state === 'delivered') {
                told.current.set(message, tries + 1);
                const earlier = await onDelivered?.(sessionId, m.deliveredTo);
                if (earlier) setPendingRef.current((list) => list.filter((x) => x.message !== message));
                return;
              }
              setPendingRef.current((list) =>
                list.map((x) =>
                  x.message !== message || x.state !== 'pending'
                    ? x
                    : { ...x, state: 'submitted', turn: m.turn ?? x.turn, queuedAt: steadyNow() }
                )
              );
            }),
    [offered, getMessage, onDelivered, sessionId]
  );
  useListRead(feed, 'sent', readOffered, QUEUED_POLL_MS, false);

  // The turns on screen or within NEAR_PX of it, told as the chat scrolls.
  // A browser without IntersectionObserver is told every turn.
  const nearRef = useRef(onNearTurns);
  nearRef.current = onNearTurns;
  const turnIdList = session.turnsList.map((t) => t.id).join('\n');
  useEffect(() => {
    if (!nearRef.current || turnIdList === '') return;
    const ids = turnIdList.split('\n');
    if (typeof IntersectionObserver === 'undefined') {
      nearRef.current(ids);
      return;
    }
    const idOf = new Map<Element, string>();
    for (const id of ids) {
      const el = turnEls.current.get(id);
      if (el) idOf.set(el, id);
    }
    const seen = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = idOf.get(e.target);
          if (e.isIntersecting && id) seen.add(id);
        }
        if (seen.size > 0 && !timer)
          timer = setTimeout(() => {
            timer = null;
            const batch = [...seen];
            seen.clear();
            nearRef.current?.(batch);
          }, NEAR_BATCH_MS);
      },
      { root: msgsRef.current, rootMargin: `${NEAR_PX}px 0px` }
    );
    for (const el of idOf.keys()) io.observe(el);
    return () => {
      io.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [turnIdList, session.id]);

  // The line under the box already says why this message did not run: it is the
  // session's why, in the very words the message was refused with. Any other
  // words are another reason, and stay on the message.
  const saidBelow = (p: Pending) => !!session.why && p.error === refusalText(session.why, p.agent ?? ownAgent, nextName);
  // One message not yet a turn. A refused one carries the service's words,
  // unless the line under the box has them, Edit (back to the box) and Dismiss.
  const pendingRow = (p: Pending) => {
    // The record says AgentBus sent it, before its text is read.
    const byAgentBus = p.origin?.kind === 'result' || !!p.retry;
    const notice = noticeOf(p);
    return (
    <div
      key={p.key}
      className={`tb pending${p.state === 'submitted' ? ' queued' : ''}${p.state === 'failed' ? ' failed' : ''}`}
      data-key={p.key}
    >
      {isCommandResult(p, notice) ? (
        <CommandCard text={notice?.body ?? p.prompt} />
      ) : (
        <>
          {byAgentBus && <OriginLine turn={p} notice={notice} agents={agents} />}
          <div className={`m-user${byAgentBus ? ' from-agent' : ''}`}>
            <div dir="auto" className="bubble prog">{(notice ? notice.body : p.prompt) || (p.fromRecord ? '…' : '')}</div>
          </div>
        </>
      )}
      {p.state === 'failed' ? (
        <div className="tb-foot">
          {!saidBelow(p) && (
            <Notice kind="error" inline>
              {p.error}
            </Notice>
          )}
          <Button kind="link" className="pend-back" onClick={() => takeBack(p)}>
            Edit
          </Button>
          <Button kind="link" className="pend-dismiss" onClick={() => dismiss(p)}>
            Dismiss
          </Button>
        </div>
      ) : (
        <div className="tb-foot">
          <span className={`tb-state${p.waitWhy ? ' whole' : ''}`}>
            {p.state === 'sending'
              ? STATE.sending
              : p.state === 'pending'
                ? 'sent to the running turn'
              : waitWord(p, now)
                ? waitWord(p, now)
              : p.state === 'submitted' && notSteeredLine(p.steer, ownHarness)
                ? `${STATE.submitted} · ${notSteeredLine(p.steer, ownHarness)}`
              : p.state === 'submitted'
                ? p.ahead
                  ? `${STATE.submitted} · runs after ${p.ahead === 1 ? 'the working turn' : `${p.ahead} turns`}`
                  : p.queuedAt !== undefined && steadyNow() - p.queuedAt < RUNNER_WAIT_MS
                    ? `${STATE.waiting} for ${p.agent === SHELL_HARNESS ? 'the command' : 'the agent'}`
                    : `${STATE.submitted} · waiting for a runner`
                : `${STATE.waiting} for ${p.agent === SHELL_HARNESS ? 'the command' : 'the agent'}`}
          </span>
          {p.state === 'submitted' && p.turn && onCancelQueued && !p.byOthers && (
            <>
              <Button kind="link" className="pend-edit" disabled={!!p.cancelling || !!p.promptLoading} onClick={() => withdraw(p, 'edit')}>
                {p.cancelling === 'edit' ? 'Editing…' : 'Edit'}
              </Button>
              <Button kind="link" className="pend-cancel" disabled={!!p.cancelling} onClick={() => withdraw(p, 'cancel')}>
                {p.cancelling === 'cancel' ? 'Cancelling…' : 'Cancel'}
              </Button>
            </>
          )}
          {p.cancelError && (
            <Notice kind="error" inline>
              {p.cancelError}
            </Notice>
          )}
        </div>
      )}
    </div>
    );
  };
  // A refused message stays where it was sent: after the turns there were
  // then (n, the newest turn's number at the send), so it never sits below a
  // later turn. Other messages are last.
  const refusedAfter = (n: number) => shownPending.filter((p) => p.state === 'failed' && p.turnsAtSend === n && n < turnCount);

  // Each "!" command goes after the turn that started before it.
  const placed = commandsAfter(session.turnsList, commands ?? []);
  // What came after turn i (-1: before the first) and is no turn.
  const between = (i: number) => (
    <>
      {placed.get(i)?.map((r) => <ShellEntry key={r.id} run={r} />)}
    </>
  );

  const since = (ms: number | undefined) => (ms !== undefined && !isNaN(ms) ? formatElapsed(now - ms) : undefined);

  // The chat is prompts and replies, under one header line per turn. A turn's
  // calls and how it continued are in the panel, so opening a turn never
  // makes the chat move. An error line is the exception: it stays on its turn.

  const below = askArchive ? goesWithLine(goesWith?.length ?? 0, askArchive.every) : undefined;
  return (
    <main id="convo" data-session={session.id}>
      {askArchive && onArchiveSession && (
        <ConfirmDialog
          className="archive-ask"
          title={`Archive this ${SESSION}?`}
          line={
            below ? (
              <>
                <p>{archiveLine(place)}</p>
                <p className="goes-with">{below}</p>
              </>
            ) : (
              archiveLine(place)
            )
          }
          action="Archive"
          busyAction="Archiving…"
          onConfirm={() => onArchiveSession(session.id, true)}
          onClose={() => setAskArchive(null)}
        />
      )}
      <header id="c-head" className="colhead">
        {onBack && <BackButton label="Sessions" onClick={onBack} />}
        {renaming && onRename ? (
          <TitleEdit
            className="c-title-input"
            title={session.title}
            onSave={(t) => onRename(session.id, t)}
            onDone={() => setRenaming(false)}
          />
        ) : (
          <>
            {/* Where the session sits in the tree of asks, on one short line:
                the top asker and the direct one, each a link cut short, "…"
                for the levels between, then this session's title. */}
            {onOpenSession &&
              shownAskers(crumbs).map((c, i) => (
                <React.Fragment key={c ? c.id : `gap-${i}`}>
                  {c ? (
                    <span className="c-crumb" title={c.label}>
                      <OpenSessionLink session={c.id} onOpen={onOpenSession}>
                        {c.label}
                      </OpenSessionLink>
                    </span>
                  ) : (
                    <span className="sep c-crumb-gap">…</span>
                  )}
                  <span className="sep" aria-hidden>
                    ›
                  </span>
                </React.Fragment>
              ))}
            <div
              className={`colhead-title ${onRename ? 'c-title-edit' : ''}`}
              title={onRename ? 'Rename' : undefined}
              onClick={onRename ? () => setRenaming(true) : undefined}
            >
              {session.title}
            </div>
            {/* The same status slot as the list card, less the mode, which the
                label after the agent says: a lock when archived, and the
                latest turn's state as an icon. Not whether it is old: that
                follows the list's clock, and its card there says it. */}
            <SessionStatus lock={archived ? 'Archived' : null} state={state} />
            {/* The session's one agent, and for a thread another agent asked
                for, a link to the thread that asked. */}
            {/* A session not listed yet has no start: its agent is not known. */}
            {headAgent === '' ? (
              <span className="c-agent">
                <span className="dim">{session.started ? 'No agent set' : 'Agent not known'}</span>
              </span>
            ) : (
              <span className="c-agent" data-agent={headAgent} title={ownSaved && agentTip(ownSaved)}>
                {agentStatus && ownSaved && agentStatus(ownSaved)}
                <span className="c-agent-name">{agentNameOf(headAgent, agents)}</span>
              </span>
            )}
            {/* Where the session runs, as a fact: its folder, or the kind of
                copy. A label, not a control: the agent's mode decides it. */}
            {where && (
              <span className="c-agent c-where" title={where.tip}>
                {where.text}
              </span>
            )}
            {stepTitle(session.origin) && <RunLink run={session.origin!.run}>{stepTitle(session.origin)}</RunLink>}
            {session.origin?.kind === 'asked' && session.origin.session && onOpenSession && crumbs.length === 0 && (
              <OpenSessionLink session={session.origin.session} onOpen={onOpenSession}>
                Asked by another {SESSION}
              </OpenSessionLink>
            )}
            {onRename && (
              <button type="button" className="c-rename" aria-label="Rename" title="Rename" onClick={() => setRenaming(true)}>
                <PencilIcon />
              </button>
            )}
            {(onExport || onArchiveSession) && (
              <div className="c-acts">
                {onExport && (
                  <Button
                    kind="link"
                    className="c-export"
                    title={`Save this ${SESSION}'s events as one .jsonl file`}
                    disabled={exporting}
                    onClick={doExport}
                  >
                    {exporting ? `Exporting… ${exported.toLocaleString('en-US')} ${exported === 1 ? 'event' : 'events'}` : 'Export'}
                  </Button>
                )}
                {exporting && (
                  <Button kind="link" className="c-export-cancel" title="Stop the export; nothing is saved" onClick={() => exportAbort.current?.abort()}>
                    Cancel
                  </Button>
                )}
                {onArchiveSession && (
                  <Button
                    kind="quiet"
                    small
                    className="c-archive"
                    disabled={archiving}
                    title={archiveTip(!!archived, place)}
                    onClick={doArchive}
                  >
                    {archived ? 'Unarchive' : 'Archive'}
                  </Button>
                )}
              </div>
            )}
            {(actError || unopened) && (
              <div className="c-act-note">
                <Notice kind="error" className="c-act-error" role="alert">
                  {actError ?? `The turn cannot be read. Its error: ${unopened}`}
                </Notice>
                <Button kind="link" className="c-act-dismiss" onClick={() => (actError ? setActError(null) : onUnopenedSeen?.())}>
                  Dismiss
                </Button>
              </div>
            )}
          </>
        )}
      </header>
      <div id="c-msgs" ref={msgsRef} onScroll={onMsgsScroll}>
        <div className="c-in" ref={contentRef}>
          {older ? (
            // The session's first turns are not read yet: one line says how
            // many, and reads the next page of them. Scrolling near it does too.
            <div className="c-older" data-older={turnsHeld[0]?.turnNumber}>
              {loadingOlder ? (
                <span className="dim">Loading earlier turns…</span>
              ) : (
                <Button kind="link" className="c-older-load" onClick={loadOlder}>
                  {earlierTurns(turnsHeld[0]?.turnNumber)}
                </Button>
              )}
            </div>
          ) : (
            <>
              {/* What came before the first turn, once the first turn is held. */}
              {between(-1)}
              {refusedAfter(0).map(pendingRow)}
            </>
          )}
          {session.turnsList.map((turn, ti) => {
            // A turn stopped before it started (a Cancel or an Edit of a
            // queued message) shows nothing; what follows it still shows. A
            // continue AgentBus dropped says why, in one quiet line.
            // Whatever follows a turn renders the same, whatever the turn
            // looks like. It stays out of TurnBlock, which renders the turn
            // alone, so typing in the box never renders a turn again.
            if (neverStarted(turn)) {
              const dropped = waitWord(turn, now);
              return (
                <React.Fragment key={turn.id}>
                  {dropped && (
                    <div className="note" data-dropped={turn.id}>
                      {dropped}
                    </div>
                  )}
                  {between(ti)}
                  {refusedAfter(turn.turnNumber).map(pendingRow)}
                </React.Fragment>
              );
            }
            const isSelected = selectedTurn?.id === turn.id;
            // The selected turn carries the mark at the turn and call levels.
            const mark = panelOpen && isSelected && level !== 'session' ? 'sel lvl-sel' : '';
            const liveEvents = liveEventsOf(turn);
            const folder = turnFolder(turn);
            const facts = replyFacts && isReplyCard(turn) ? replyFacts(turn.origin!) : undefined;
            return (
              <React.Fragment key={turn.id}>
                <TurnBlock
                  turn={turn}
                  first={ti === 0 && !older}
                  mark={mark}
                  agents={agents}
                  files={files}
                  folder={folder && folder !== sessionFolder ? folder : undefined}
                  live={live !== undefined}
                  liveEvents={liveEvents}
                  notes={notesIn(turn)}
                  // The clock matters only to a turn with a live status; the
                  // others get a fixed value, so its ticks leave them alone.
                  now={liveEvents ? now : 0}
                  stopping={!!stopping?.has(turn.id)}
                  onSelect={selectTurn}
                  onOpenError={openError}
                  onOpenStep={openStep}
                  onOpenSession={onOpenSession ? openSessionOf : undefined}
                  onOpenTurn={onOpenTurn ? openTurnOf : undefined}
                  onStopAsked={onStopAsked ? stopAsked : undefined}
                  onStopTurn={canStop && turn.id === stopTarget?.id ? stopLast : undefined}
                  replyAsk={facts?.ask}
                  register={registerTurn}
                />
                {between(ti)}
                {refusedAfter(turn.turnNumber).map(pendingRow)}
              </React.Fragment>
            );
          })}
          {shownPending.filter((p) => !(p.state === 'failed' && p.turnsAtSend < turnCount)).map(pendingRow)}
          {archived && archive && <ArchivedNote archive={archive} last={session.last} place={place} machineName={machineName} sessionName={(id) => sessionOf?.(id)?.title || id} />}
        </div>
      </div>

      <div id="c-reply">
        {awayFromEnd && (
          // A strip as wide as the message box, so the button centres on the
          // box and the messages, not on the whole column.
          <div className="c-jump-at">
            <button type="button" className="icon-btn c-jump" onClick={jumpToEnd} aria-label="Scroll to the newest message" title="Scroll to the newest message">
              <ArrowDownIcon />
            </button>
          </div>
        )}
        {(waits ?? []).length > 0 && (
          // What this session waits on, one level (his rule, 2026-12-09): one
          // line per session it asked that is still under way. A row goes when its work ends; the result
          // shows where it always did.
          <div className="waiting-on" role="group" aria-label="Waiting on">
            <div className="sub-h first">Waiting on</div>
            {(waits ?? []).map((n) => {
              const look = doingLook(n, now);
              const stop = turnsBelow(n);
              const title = sessionTitle(n.row);
              // The kind pill names the session's agent on hover (Builder).
              const agentName = kindOf(n.row) === 'agent' ? nodeTitle(n.row, agents).name : undefined;
              return (
                <WaitRow
                  key={n.id}
                  kind={kindOf(n.row)}
                  data={{ session: n.id, doing: n.doing }}
                  tone={look.cls}
                  title={
                    onOpenSession ? (
                      <OpenSessionLink session={n.id} onOpen={onOpenSession}>
                        {shortTitle(title)}
                      </OpenSessionLink>
                    ) : (
                      shortTitle(title)
                    )
                  }
                  titleText={nodeTitle(n.row, agents).whole}
                  kindTitle={agentName}
                  word={look.word}
                  // How long its work has run; a queued or waiting one has none.
                  time={turnAtWork(n.doing) ? since(n.sinceMs) : undefined}
                  // Stop stops every turn under way there and below it.
                  onStop={onStopAsked && stop.length > 0 ? () => Promise.all(stop.map((t) => onStopAsked(t))) : undefined}
                  stopKey={stop.join(',')}
                />
              );
            })}
          </div>
        )}
        {offers}
        <form className="box" onSubmit={send}>
          <textarea
            id="input"
            dir="auto"
            ref={inputRef}
            rows={1}
            placeholder={`Message ${nextName || agentName || 'the agent'}…`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !composing(e.nativeEvent)) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            disabled={!canSend}
          />
          <div className="box-row">
            {/* The box holds only Send (or Queue). Stop is on the running
                turn's status line. */}
            <button
              type="submit"
              className="go"
              title={sendLabel === 'Queue' ? 'Runs after the running turn' : undefined}
              disabled={!canSend || draft.trim() === ''}
            >
              {sendLabel}
            </button>
          </div>
        </form>
        {onSend && (footLine || noSteer) && (
          <div className="reply-foot">
            <span className="reply-why"><KeyLinks text={(footLine ?? noSteer)!} /></span>
          </div>
        )}
        {sendError && <Notice kind="error">{sendError}</Notice>}
      </div>
    </main>
  );
};

// One line in Waiting on: the state's colour, the title (cut short, whole on
// hover), the state's word, how long it has run, and Stop. Stop sits last on
// every row, its slot held empty when there is nothing to stop.
const WaitRow: React.FC<{
  kind: 'agent' | 'command';
  // The kind pill's hover: the session's agent's name.
  kindTitle?: string;
  tone: 'run' | 'warn' | 'bad' | 'dim';
  title: React.ReactNode;
  titleText: string;
  word: string;
  time?: string;
  onStop?: () => Promise<unknown>;
  // What Stop stops: a new set starts Stop afresh, so a row never keeps
  // "Stopping…" for work it no longer shows.
  stopKey?: string;
  data: Record<string, string>;
}> = ({ kind, kindTitle, tone, title, titleText, word, time, onStop, stopKey, data }) => (
  <div className="wait-row" {...Object.fromEntries(Object.entries(data).map(([k, v]) => [`data-${k}`, v]))}>
    <i className={`live ${tone}`} role="img" title={word} aria-label={word} />
    <KindPill kind={kind} title={kindTitle} />
    <span className="wait-title" title={titleText}>
      {title}
    </span>
    <span className={`wait-state ${tone}`}>{word}</span>
    {time && <span className="wait-time">{time}</span>}
    <span className="wait-stop-slot">{onStop && <WaitStop key={stopKey} onStop={onStop} />}</span>
  </div>
);

// Stop on a row: asks once, says Stopping… until the row goes, and shows a
// refusal in the API's words. The running turn's status line uses it too,
// with stopping given: the column then owns Stopping… and the refusal.
const WaitStop: React.FC<{ onStop: () => Promise<unknown>; stopping?: boolean }> = ({ onStop, stopping }) => {
  const [own, setBusy] = useState(false);
  const busy = stopping ?? own;
  const [err, setErr] = useState<string | null>(null);
  const stop = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onStop();
    } catch (e) {
      setBusy(false);
      setErr((e as Error).message);
    }
  };
  return (
    <>
      <Button kind="link" className="wait-stop" disabled={busy} onClick={stop}>
        {busy ? 'Stopping…' : 'Stop'}
      </Button>
      {err && (
        <Notice kind="error" inline>
          {err}
        </Notice>
      )}
    </>
  );
};
