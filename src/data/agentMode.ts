// An agent's mode, which AgentBus asks for and no screen shows: every agent works
// in the folder itself. What it may do is its key's to say (data/apiKeys.ts).
import { SavedAgent, WorkspaceMode } from '../types';

// A new agent's mode.
export const DEFAULT_AGENT_MODE: WorkspaceMode = 'direct';

// The mode a saved agent names, if it names one.
export const agentMode = (a: Pick<SavedAgent, 'mode'> | undefined): WorkspaceMode | undefined => a?.mode || undefined;
