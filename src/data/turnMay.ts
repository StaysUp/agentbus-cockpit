// What the next message may do, for the line next to the message box.
// A copy always keeps the AgentBus sandbox. A folder or scratch turn asks
// for no sandbox when the saved agent has box none, or when the draft is a
// "!" command. While the saved agent is unknown, a folder or scratch turn
// that is not a command shows no line: the sandbox depends on that agent.
// The line describes that sandbox. It does not say whether a key will allow
// the turn.
import { SavedAgent, SessionPlace } from '../types';
import { bangLine } from './commands';
import {
  MAY_CODEX,
  MAY_COPY,
  MAY_FOLDER,
  MAY_HOVER_CODEX,
  MAY_HOVER_COPY,
  MAY_HOVER_FOLDER,
  MAY_HOVER_NONE,
  MAY_HOVER_SCRATCH,
  MAY_NONE,
  MAY_SCRATCH,
} from '../words';

export interface MayAsk {
  place: SessionPlace;
  agent?: SavedAgent;
  harness: string;
  command: boolean;
}

export interface MayShown {
  text: string;
  hover: string;
}

const sandboxed = (place: SessionPlace): MayShown => {
  if (place === 'copy') return { text: MAY_COPY, hover: MAY_HOVER_COPY };
  if (place === 'none') return { text: MAY_SCRATCH, hover: MAY_HOVER_SCRATCH };
  return { text: MAY_FOLDER, hover: MAY_HOVER_FOLDER };
};

const noneHover = (harness: string): string => (harness === 'codex' ? MAY_HOVER_CODEX : MAY_HOVER_NONE);

// Whether this message asks to run with no AgentBus sandbox.
export const asksNoSandbox = (place: SessionPlace, command: boolean, agent?: SavedAgent): boolean =>
  place !== 'copy' && (command || agent?.box === 'none');

export function turnMay(ask: MayAsk): MayShown | null {
  if (ask.place !== 'copy' && !ask.command && !ask.agent) return null;
  const harness = ask.command ? 'shell' : ask.agent?.harness || ask.harness;
  if (!asksNoSandbox(ask.place, ask.command, ask.agent)) return sandboxed(ask.place);
  if (harness === 'codex') return { text: MAY_CODEX, hover: MAY_HOVER_CODEX };
  return { text: MAY_NONE, hover: noneHover(harness) };
}

// Whether the draft is a "!" command.
export const mayCommand = (draft: string): boolean => bangLine(draft) !== null;
