// An agent's mode: where its edits land, in the person's folder (Direct) or in
// a copy (Copy). What it may do is its key's lines' to say (data/apiKeys.ts). A
// Copy agent always works in a copy: a turn of it in a session that works in
// the folder is refused (409).
import { modeOf, SavedAgent, SessionPlace, WorkspaceMode } from '../types';

// Each mode's name on screen.
export const MODE_WORD: Record<WorkspaceMode, string> = { direct: 'Direct', copy: 'Copy' };

// A new agent's mode. People make the first agents, the chiefs, and those
// run Direct; contained agents are mostly made by other agents.
export const DEFAULT_AGENT_MODE: WorkspaceMode = 'direct';

// The mode a saved agent names, if it names one.
export const agentMode = (a: Pick<SavedAgent, 'mode'> | undefined): WorkspaceMode | undefined => (a?.mode ? modeOf(a) : undefined);

// Whether a refused send is the mode refusal. The API's error carries no code,
// so the cockpit reads it from what it already knows. Any other refusal is not.
export const modeRefused = (err: unknown, place: SessionPlace, agent: SavedAgent | undefined): boolean =>
  (err as { status?: number })?.status === 409 && place === 'direct' && agentMode(agent) === 'copy';
