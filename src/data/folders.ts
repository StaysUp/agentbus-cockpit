import { createContext, useContext } from 'react';
import { compareApiTime } from './apiTime';

// The machine a session was last started on, so the dialog offers it first.
const MACHINE_KEY = 'agentbus.machine';

export function lastMachine(): string | undefined {
  try {
    return localStorage.getItem(MACHINE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function rememberMachine(machine: string): void {
  try {
    localStorage.setItem(MACHINE_KEY, machine);
  } catch {
    // Storage blocked: the first online machine is offered next time.
  }
}

// A folder a runner reported, from GET /api/v0/folders. The path stays on the
// machine that owns it: name is its last part only.
export interface FolderInfo {
  ref: string;
  name: string;
  machine?: string;
  runner?: string;
  // How a copy of it is made, as its machine reported: the method, the one it
  // falls back to, since when, and reason (stale, not_reported or
  // older_agentbus) when the report cannot be trusted now.
  method?: string;
  fallback?: string;
  since?: string;
  reported_at?: string;
  reason?: string;
  // When an agent last worked in it, and whether the folder is gone from its
  // machine. A missing folder is never offered to start in.
  used?: string;
  missing?: boolean;
}

// The folder to show for a turn or session: the folder's name when the API
// lists its reference, else the path the turn named. A turn on a runner
// built from a snapshot names its copy's path there, not the person's folder.
export function folderLabel(folder: string | undefined, ref: string | undefined, folders: FolderInfo[]): string | undefined {
  if (ref) {
    const f = folders.find((x) => x.ref === ref);
    if (f?.name) return f.name;
  }
  return folder || undefined;
}

// The folders the service lists, for every screen that shows a folder. Empty
// when the source lists none.
export const FoldersContext = createContext<FolderInfo[]>([]);

export function useFolders(): FolderInfo[] {
  return useContext(FoldersContext);
}

// A session's folder reference: its row's, else its latest turn's.
export function sessionFolderRef(s: { folder_ref?: string; turnsList?: { folderRef?: string }[] }): string | undefined {
  if (s.folder_ref) return s.folder_ref;
  const turns = s.turnsList ?? [];
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].folderRef) return turns[i].folderRef;
  return undefined;
}

// How many recent folders the New session dialog offers.
export const RECENT_KEEP = 10;

// The folders to offer, from a machine's: the one used last first, one never
// used last, a missing one never.
export const foldersToOffer = (folders: FolderInfo[]): FolderInfo[] => folders.filter((f) => !f.missing).sort((a, b) => compareApiTime(b.used, a.used));
