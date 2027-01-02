// How a new session is opened. The person picks the agent, and may pick one folder:
// the session then works in that folder itself. With none it works in a fresh scratch
// folder (scratch own), on the machine picked or on the one that takes its first turn:
// POST /api/v0/sessions for every agent, as no workspace is made. The service finds the
// folder's workspace: POST /api/v0/sessions gets the agent and the folder, and no
// workspace. It refuses that for an agent with no mode of its own, which works
// wherever its workspace does. So for one of those the workspace is made first
// (POST /api/v0/workspaces, mode direct), then the session in it. Which of the two
// calls is made is decided here only (startsWithoutWorkspace).
//
// Every API name this uses is in SESSION_START_API, so a rename is one edit.
import { RunRequest, SavedAgent } from '../types';
import { agentMode } from './agentMode';
import { sessionAgentBody } from './sessionAgent';

export const SESSION_START_API = {
  // The folder fields: one folder, typed or listed, and its machine.
  folder: 'folder',
  folderRef: 'folder_ref',
  machine: 'machine',
  // For one with no folder: own, a new empty one.
  scratch: 'scratch',
} as const;

// Whether a new session is made with no workspace named: in a scratch folder it has
// none, and for a folder the service picks it from the agent's mode. For an agent with none the workspace is made first.
export function startsWithoutWorkspace(agent: SavedAgent | undefined, req: Pick<RunRequest, 'scratch'>): boolean {
  return !!req.scratch || !!agentMode(agent);
}

// The body of POST /api/v0/sessions where the service picks the workspace:
// the session's agent and its one folder (typed, or listed), with no
// workspace and no mode. The title and key are added by the caller.
export function sessionStartBody(req: Omit<RunRequest, 'prompt'>): Record<string, unknown> {
  const body: Record<string, unknown> = { ...sessionAgentBody(req.sessionAgent ?? req.agent) };
  if (req.scratch) body[SESSION_START_API.scratch] = req.scratch;
  else if (req.folder_ref) body[SESSION_START_API.folderRef] = req.folder_ref;
  else if (req.folder) body[SESSION_START_API.folder] = req.folder;
  if (req.machine) body[SESSION_START_API.machine] = req.machine;
  return body;
}

