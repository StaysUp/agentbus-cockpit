import React from 'react';
import { createPortal } from 'react-dom';
import { stateTone, stateWord, TurnState } from '../data/turnState';
import type { Tone } from '../data/tree';
import {
  ArrowDown,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleStop,
  CircleX,
  Clock,
  Copy,
  Cpu,
  ExternalLink,
  Folder,
  Info,
  LayoutGrid,
  Library,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Menu,
  MessageSquare,
  Monitor,
  Network,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Play,
  Plug,
  Plus,
  Server,
  Trash2,
  Unplug,
  Workflow,
  X,
} from 'lucide-react';

// The cockpit's icons, from Lucide (thin-stroke, ISC), re-exported under the
// cockpit's own names so callers do not change. Every action icon lives here,
// one icon per action; colour is currentColor.

export const ChevIcon: React.FC = () => <ChevronRight size={12} strokeWidth={2} aria-hidden="true" />;

export const DownIcon: React.FC = () => <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />;

export const BackIcon: React.FC = () => <ChevronLeft size={14} strokeWidth={2} aria-hidden="true" />;

export const MenuIcon: React.FC = () => <Menu size={14} strokeWidth={1.9} aria-hidden="true" />;

export const PencilIcon: React.FC = () => <Pencil size={12} strokeWidth={1.8} aria-hidden="true" />;

// The three things a row can do besides the pencil: open a need's long how-to
// in the right pane, add, and remove.
export const InfoIcon: React.FC = () => <Info size={14} strokeWidth={1.8} aria-hidden="true" />;

export const RunIcon: React.FC = () => <Play size={13} strokeWidth={1.8} aria-hidden="true" />;

export const StopIcon: React.FC = () => <CircleStop size={13} strokeWidth={1.8} aria-hidden="true" />;

export const TrashIcon: React.FC = () => <Trash2 size={13} strokeWidth={1.8} aria-hidden="true" />;

export const SignOutIcon: React.FC = () => <LogOut size={13} strokeWidth={1.8} aria-hidden="true" />;

// OutsideIcon marks a link that leaves the cockpit.
export const OutsideIcon: React.FC = () => <ExternalLink size={12} strokeWidth={1.8} aria-hidden="true" />;

// What a row is: a key by who holds it, and the kinds that have no mark.
export const AgentIcon: React.FC = () => <Bot size={16} strokeWidth={1.7} aria-hidden="true" />;
export const KeyIcon: React.FC = () => <KeyRound size={16} strokeWidth={1.7} aria-hidden="true" />;
export const SignInIcon: React.FC = () => <LogIn size={16} strokeWidth={1.7} aria-hidden="true" />;
export const ModelIcon: React.FC = () => <Cpu size={16} strokeWidth={1.7} aria-hidden="true" />;
export const IntegrationIcon: React.FC = () => <Plug size={16} strokeWidth={1.7} aria-hidden="true" />;
export const AutomationIcon: React.FC = () => <Workflow size={16} strokeWidth={1.7} aria-hidden="true" />;
export const AppIcon: React.FC = () => <LayoutGrid size={16} strokeWidth={1.7} aria-hidden="true" />;
export const MachineIcon: React.FC = () => <Server size={16} strokeWidth={1.7} aria-hidden="true" />;

export const ArrowDownIcon: React.FC = () => <ArrowDown size={16} strokeWidth={2} aria-hidden="true" />;

export const FoldCloseIcon: React.FC = () => <PanelLeftClose size={16} strokeWidth={1.8} aria-hidden="true" />;

export const FoldOpenIcon: React.FC = () => <PanelLeftOpen size={16} strokeWidth={1.8} aria-hidden="true" />;

export const HintIcon: React.FC = () => <CircleAlert size={14} strokeWidth={2} aria-hidden="true" />;

export const PlusIcon: React.FC = () => <Plus size={12} strokeWidth={2} aria-hidden="true" />;

// A folder in Choose a folder: each row, and the row that goes up.
export const FolderIcon: React.FC = () => <Folder size={14} strokeWidth={1.8} aria-hidden="true" />;

export const CopyIcon: React.FC = () => <Copy size={12} strokeWidth={1.7} aria-hidden="true" />;

export const TickIcon: React.FC = () => <Check size={13} strokeWidth={2.5} aria-hidden="true" />;

export const CloseIcon: React.FC = () => <X size={16} strokeWidth={2.2} aria-hidden="true" />;

// LockIcon marks an archived session, hidden from the list.
export const LockIcon: React.FC = () => <Lock size={14} strokeWidth={1.8} aria-hidden="true" />;

// OldIcon marks a session with no activity for a long time (data/oldSession.ts).
export const OldIcon: React.FC = () => <Clock size={13} strokeWidth={1.8} aria-hidden="true" />;


// MapIcon opens the map: the whole tree of asks, on its own page.
export const MapIcon: React.FC = () => <Network size={14} strokeWidth={1.8} aria-hidden="true" />;

// Navigation icons for the left column's foot nav.
export const CockpitNavIcon = Monitor;
export const MachinesNavIcon = Server;
export const LibraryNavIcon = Library;
export const KeysNavIcon = KeyRound;
export const PackagesNavIcon = Package;
export const FeedbackNavIcon = MessageSquare;

// The one copy button. It says in a bubble beside it that the text was copied, or
// that it could not be: a browser refuses, and one that opened the page without
// https from another machine has no clipboard at all. The text is then in the
// bubble to select, unless it is on screen beside the button (onScreen). The
// bubble lies over the page, so nothing moves and no box cuts it. label: what it
// copies, where the place does not say.
export const COPIED = 'Copied';
export const NOT_COPIED = 'Could not copy. Select the text and copy it.';
export const CopyButton: React.FC<{ text: string; label?: string; onScreen?: boolean }> = ({ text, label, onScreen }) => {
  const [says, setSays] = React.useState<{ copied: boolean } | null>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  const close = React.useCallback(() => setSays(null), []);
  // What it said was of the text before.
  React.useEffect(close, [text, close]);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setSays({ copied: true });
    } catch {
      setSays({ copied: false });
    }
  };

  return (
    <>
      <button ref={button} type="button" className="copy" onClick={handleCopy} title={label ?? 'Copy'} aria-label={label ?? 'Copy'}>
        {says?.copied ? <TickIcon /> : <CopyIcon />}
      </button>
      {says && button.current && <CopySays anchor={button.current} says={says} text={onScreen ? undefined : text} onClose={close} />}
    </>
  );
};

const CopySays: React.FC<{ anchor: HTMLElement; says: { copied: boolean }; text?: string; onClose: () => void }> = ({ anchor, says, text, onClose }) => {
  const box = React.useRef<HTMLDivElement>(null);
  const [pos, setPos] = React.useState<React.CSSProperties>({ visibility: 'hidden' });
  React.useLayoutEffect(() => {
    // Under the button, or over it where there is more room, and never past the screen.
    // Text to select that is on the page is beside or under the button: over it, so
    // the bubble does not lie on that text.
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const { offsetWidth: w = 0, offsetHeight: h = 0 } = box.current ?? {};
      const clear = !says.copied && text === undefined && r.top > h + 12;
      const up = clear || (r.bottom + 4 + h > window.innerHeight - 8 && r.top > window.innerHeight - r.bottom);
      setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, says, text]);
  React.useEffect(() => {
    if (says.copied) {
      const t = setTimeout(onClose, 1500);
      return () => clearTimeout(t);
    }
    // It stays until the person is done with it. On window and first, so Esc closes
    // this alone and not the dialog or the pane it is in.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    const away = (e: MouseEvent) => {
      const at = e.target as Node;
      if (!box.current?.contains(at) && !anchor.contains(at)) onClose();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', away);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', away);
    };
  }, [says, anchor, onClose]);
  // A click in it is not one on the row or the turn the button is in.
  const own = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div ref={box} className={`copy-says${says.copied ? '' : ' failed'}`} role={says.copied ? 'status' : 'alert'} style={pos} onClick={own} onMouseDown={own} onKeyDown={own}>
      {says.copied ? COPIED : NOT_COPIED}
      {!says.copied && text !== undefined && <pre tabIndex={0}>{text}</pre>}
    </div>,
    // In a dialog, where a screen reader and the Tab key can reach it.
    anchor.closest('[aria-modal="true"]') ?? document.body,
  );
};

type Glyph = React.ComponentType<{ size?: number; strokeWidth?: number; 'aria-hidden'?: 'true' }>;

// What a row's status can be: a turn's state, with A2A's names, or what is
// wrong with an agent, a key, an integration, a package or a machine.
export type StatusState = TurnState | 'needs' | 'refused' | 'offline' | 'checking';

// The one map from a state to its icon, its tone (the cockpit's ok, warn and
// bad classes) and its words. There is no state for "all is well": then
// nothing is drawn.
const turn = (state: TurnState, Icon: Glyph) => ({ Icon, tone: stateTone(state), word: stateWord(state) });
const STATUS: Record<StatusState, { Icon: Glyph; tone: string; word: string }> = {
  submitted: turn('submitted', CircleDashed),
  working: turn('working', CircleDot),
  completed: turn('completed', CircleCheck),
  failed: turn('failed', CircleX),
  canceled: turn('canceled', CircleStop),
  needs: { Icon: CircleAlert, tone: 'warn', word: 'Not ready' },
  refused: { Icon: CircleX, tone: 'bad', word: 'Cannot be used' },
  offline: { Icon: Unplug, tone: 'warn', word: 'Offline' },
  checking: { Icon: CircleDashed, tone: '', word: 'Checking' },
};

// Status is the one status mark: an icon in its tone, with the reason as its
// hover text and its accessible name. Without a state it draws nothing. With
// a reason it takes the keyboard's focus, which shows the reason too (app.css
// .status-why). onOpen goes to where it is put right. It is a span, since it
// may sit in a control.
export const Status: React.FC<{ state?: StatusState; reason?: string; onOpen?: () => void }> = ({ state, reason, onOpen }) => {
  if (!state) return null;
  const { Icon, tone, word } = STATUS[state];
  // Hover text shows no code, so a command in it stands without its backticks.
  const words = reason?.replace(/`/g, '') || word;
  const open = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onOpen?.();
  };
  return (
    <span
      className={`s-ic turn-state ${tone}${reason ? ' status-why' : ''}${onOpen ? ' opens' : ''}`}
      data-state={state}
      title={words}
      aria-label={words}
      role={onOpen ? 'button' : 'img'}
      tabIndex={reason || onOpen ? 0 : undefined}
      onClick={onOpen && open}
      onKeyDown={onOpen && ((e) => (e.key === 'Enter' || e.key === ' ') && open(e))}
    >
      <Icon size={13} strokeWidth={1.8} aria-hidden="true" />
    </span>
  );
};

// One slot for a session's status marks, right after its name, the same in the
// list card and the conversation header: the running dot (as today), the
// latest turn's state, and a lock when it is archived, or a clock when it is
// old. No mode: a session works the way its agent does, so the mode shows
// once, on the agent's row. Each has its own tooltip. Colour and size are
// the muted tokens.
export const SessionStatus: React.FC<{
  running?: boolean;
  lock?: string | null;
  // Says how long the session has had no activity, when it is old. An
  // archived session shows its lock only.
  old?: string | null;
  // The latest turn's state, when the service sends one. While the running
  // dot shows, "working" says nothing more and is left out.
  state?: TurnState;
  // What is under way, for the running dot (data/tree.ts doingLook): its
  // colour (toneOf: green working, grey the rest) and its tooltip. With
  // a tone the dot carries the state, so the state icon is left out.
  tone?: Tone;
  word?: string;
}> = ({ running, lock, old, state, tone, word }) => {
  const shown = state && !(running && (state === 'working' || tone)) ? state : undefined;
  if (!running && !lock && !old && !shown) return null;
  const label = word ?? 'Running';
  return (
    <span className="s-icons">
      {running ? <i className={`live${tone ? ` ${tone}` : ''}`} role="img" title={label} aria-label={label} /> : null}
      {shown ? <Status state={shown} /> : null}
      {lock ? (
        <span className="s-ic s-lock" title={lock} aria-label={lock}>
          <LockIcon />
        </span>
      ) : old ? (
        <span className="s-ic s-old" role="img" title={old} aria-label={old}>
          <OldIcon />
        </span>
      ) : null}
    </span>
  );
};

// BusMark is the AgentBus logo: an orange bus with three navy windows and two
// white wheels, as on the site. It sits before the name in the left column.
export const BusMark: React.FC = () => (
  <svg className="bus-mark" width="22" height="17" viewBox="0 0 26 20" fill="none" aria-hidden="true">
    <rect x="1" y="2" width="24" height="13" rx="4" fill="#FE8919" />
    <rect x="4" y="5" width="5" height="4" rx="1" fill="#0B1F4D" />
    <rect x="10.5" y="5" width="5" height="4" rx="1" fill="#0B1F4D" />
    <rect x="17" y="5" width="5" height="4" rx="1" fill="#0B1F4D" />
    <circle cx="7" cy="16" r="2.6" fill="#FFFFFF" />
    <circle cx="19" cy="16" r="2.6" fill="#FFFFFF" />
  </svg>
);
