// An agent's mode: where its edits land, in the person's folder (Direct) or in
// a copy (Copy). What it may do is its key's lines' to say (data/apiKeys.ts).
import { AgentBox, SavedAgent, WorkspaceMode } from '../types';

// Each mode's name on screen.
export const MODE_WORD: Record<WorkspaceMode, string> = { direct: 'Direct', copy: 'Copy' };

// The same for an agent, which may have none: it works in its workspace's mode.
export const AGENT_MODE_WORD: Record<WorkspaceMode | '', string> = { ...MODE_WORD, '': 'Follows the workspace' };

// An agent's box, where it is a choice of three.
export const BOX_WORD: Record<AgentBox, string> = { asker: 'As whoever asks it', '': 'On', none: 'Off' };

// A new agent's mode. People make the first agents, the chiefs, and those
// run Direct; contained agents are mostly made by other agents.
export const DEFAULT_AGENT_MODE: WorkspaceMode = 'direct';

// The mode a saved agent names, if it names one.
export const agentMode = (a: Pick<SavedAgent, 'mode'> | undefined): WorkspaceMode | undefined => a?.mode || undefined;
