// The cockpit's own words for the things it names, in one place, so a rename
// is one edit here. The nouns match the API (/api/v0/sessions, /agents,
// /runners, /subscriptions). Text the API sends is shown in its own words and
// is not here.

// The product, as the person meets it. Never "control" or "the service" on
// screen: that is the framework's word for its own part.
export const PRODUCT = 'AgentBus';

// The line next to the message box, and the hover that holds the rest.
// Issue #304: what the next message may do, in the approved words.
export const MAY_FOLDER = 'Runs without asking, in a sandbox.';
export const MAY_COPY = 'Runs without asking, on a sandboxed copy.';
export const MAY_SCRATCH = 'Runs without asking, in a scratch sandbox.';
export const MAY_CODEX = "Runs without asking, in Codex's sandbox.";
export const MAY_NONE = 'Runs without asking, with no AgentBus sandbox.';

const MAY_WRITES =
  "the turn's private temp folder, the session cache, the session state folder, the session home when the turn runs in one, the agent's own home when it has one, and each agent tool's state. On macOS the turn may also write the Keychain lock file. Some files there stay unwritable, including .git/hooks, .git/config, shell rc files, .mcp.json, and .claude/commands.";

export const MAY_HOVER_FOLDER = `The sandbox lets the turn write this folder, ${MAY_WRITES}`;
export const MAY_HOVER_COPY = `The sandbox lets the turn write the copy, not your folder; your folder changes only when the copy is applied. It may also write ${MAY_WRITES}`;
export const MAY_HOVER_SCRATCH = `The sandbox lets the turn write scratch, ${MAY_WRITES}`;
export const MAY_HOVER_CODEX =
  "AgentBus puts no sandbox around this turn. Codex's own sandbox stays on. When the turn may edit, Codex lets it write the turn's folder and its temporary folders, and nowhere else. When it may not edit, Codex's sandbox is read-only. This screen cannot see, before the turn, whether setup left edits out.";
export const MAY_HOVER_CLAUDE =
  'AgentBus puts no sandbox around this turn. Claude Code is not started in bypassPermissions. Bash commands run without asking. File edits run without asking only in the folders the turn may edit. This screen cannot see, before the turn, whether setup left edits out. The code does not show that a shell command cannot write outside the folder.';
export const MAY_HOVER_OPENCODE =
  'AgentBus puts no sandbox around this turn. Every bash command is allowed. Edit, write and apply_patch are allowed only when the turn may edit. A path outside the folder asks, and opencode run refuses that ask. The code does not show that a bash command cannot write outside the folder.';
export const MAY_HOVER_AGY =
  'AgentBus puts no sandbox around this turn. Every command is allowed. File writes are limited to the folders the turn may edit. The code does not show that a command cannot write outside the folder.';
export const MAY_HOVER_SHELL =
  "AgentBus puts no sandbox around this command. It runs as /bin/sh -c in the turn's folder. The code does not show that the command cannot write outside the folder.";
export const MAY_HOVER_SHELL_SCRATCH =
  'AgentBus puts no sandbox around this command. It runs as /bin/sh -c in scratch. The code does not show that the command cannot write outside scratch.';

// What each field of the agent form is for, on hover over its label.
export const AGENT_HELP = {
  from: 'A harness is the tool that runs the agent. A package is a ready agent: it fills the fields below, and you can still change them.',
  harness: 'The tool that runs the agent.',
  name: 'What the agent is called. It follows From until you type one.',
  access: "How it reaches its model: the tool's own subscription, or a key that is billed by use.",
  model: 'Pick one, or type a model id. Left empty, the harness uses its own default.',
  mode: 'Direct: its edits land in your folder. Copy: its edits land in a copy of your folder.',
  box: 'The box keeps its commands inside your folder. Leave this off unless a tool it needs cannot run in the box.',
  setup: 'Whose setup its turns use: yours, or a home of its own with its own sign-in. It is set when the agent is made and cannot change after.',
} as const;

// One name for a list of turns: the API's "session". Never "conversation" or
// "chat" on screen.
export const SESSION = 'session';
export const SESSIONS = 'sessions';
export const Session = 'Session';
export const Sessions = 'Sessions';

// What stands where a session's folder shows, for one that has none.
export const NO_FOLDER = 'No folder';

// Where a key or a sign-in is kept, said the same way everywhere.
export const KEPT = `It stays in ${PRODUCT} and is never shown.`;

// Who reads Feedback.
export const FEEDBACK_TEAM = `the ${PRODUCT} team`;

// The one word for loading, with its ellipsis, wherever something is read.
export const LOADING = 'Loading…';

// The one word for leaving a dialog without acting.
export const CANCEL = 'Cancel';

// A harness by its product name, for text on screen. Its id (claude, codex,
// agy) is shown only where it is a literal id or command. The service's own
// label (GET /api/v0/harnesses) wins where the screen has it.
const HARNESS_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  agy: 'Antigravity',
  opencode: 'OpenCode',
};

export function harnessName(harness: string, label?: string): string {
  return label || HARNESS_NAMES[harness] || harness;
}

// An access by its kind, the same for every harness. The service's own label
// (GET /api/v0/harnesses) differs by harness ("Claude Code's own login"), so it
// is used only for a kind not named here, such as a provider like xai.
const ACCESS_LABELS: Record<string, string> = {
  subscription: 'Subscription',
  openrouter: 'OpenRouter key',
  api: 'API key',
};

export function accessLabel(kind: string, label?: string): string {
  return ACCESS_LABELS[kind] ?? (label || kind);
}

// The state words: one lowercase word per state, the same on the session
// card, the chat, the panel, the queue and the runners.
export const STATE = {
  sending: 'sending…',
  // A turn's states, with A2A's names (data/turnState.ts).
  submitted: 'submitted',
  working: 'working',
  completed: 'completed',
  failed: 'failed',
  canceled: 'canceled',
  // The cockpit's own steps around them.
  starting: 'starting',
  finishing: 'finishing',
  stopping: 'stopping…',
  delivered: 'delivered',
  waiting: 'waiting',
  online: 'online',
  offline: 'offline',
} as const;

// A tool call's state, in the Events, Tools and Call views alike.
export const TOOL_STATE = {
  ok: 'ok',
  failed: 'failed',
  running: 'running',
  none: 'no result',
} as const;
