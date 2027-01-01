// The cockpit's own words for the things it names, in one place, so a rename
// is one edit here. The nouns match the API (/api/v0/sessions, /agents,
// /runners, /subscriptions). Text the API sends is shown in its own words and
// is not here.

// The product, as the person meets it. Never "control" or "the service" on
// screen: that is the framework's word for its own part.
export const PRODUCT = 'AgentBus';

// The agent form's help, by PRINCIPLES' one rule: on the control when it is clear
// from itself, else in the placeholder, else on hover over the label. A group's
// whole text is its description for a screen reader, whichever of them shows it.
export const AGENT_HELP = {
  harness: 'The tool that runs the agent.',
  name: 'What the agent is called.',
  nameFrom: "It is the package's until you type one.",
  access: "How it reaches its model: the tool's own subscription, or a key that is billed by use.",
  model: 'Pick one, or type a model id. Left empty, the harness uses its own default.',
  modelOf: 'Harness default leaves the choice to the harness.',
} as const;

// One name for a list of turns: the API's "session". Never "conversation" or
// "chat" on screen.
export const SESSION = 'session';
export const SESSIONS = 'sessions';
export const Session = 'Session';
export const Sessions = 'Sessions';

// What stands where a session's folder shows, for one that has none.
export const SCRATCH_FOLDER = 'Scratch folder';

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

// Whether an agent's id is a harness's own name; shell runs commands.
export const isHarness = (id: string) => id === 'shell' || Object.hasOwn(HARNESS_NAMES, id);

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

// How an access reaches the model, in a few words: on hover over the choice in
// the agent form, and over an agent's line.
const ACCESS_HELP: Record<string, string> = {
  subscription: "reaches the model with the tool's own login, on your plan",
  openrouter: 'reaches the model with your OpenRouter key, billed by use',
  api: "reaches the model with its vendor's API key, billed by use",
};

export const accessHelp = (kind: string): string => ACCESS_HELP[kind] ?? 'reaches the model with a key, billed by use';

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
  // Beside the state, on a call the box refused something of.
  refused: 'refused',
  maybeRefused: 'possibly refused',
} as const;

// Where an old session worked, before Copy was retired (0.7.7).
export const OLD_COPY = 'Copy';
