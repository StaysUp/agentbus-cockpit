import { createContext, useContext } from 'react';
import { compareApiTime } from './apiTime';
import type { SessionSummary } from '../types';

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

// How many folders New session's picker shows at most.
export const RECENT_KEEP = 5;

// The folders to offer, from a machine's: the one used last first, one never
// used last, a missing one never.
export const foldersToOffer = (folders: FolderInfo[]): FolderInfo[] => folders.filter((f) => !f.missing).sort((a, b) => compareApiTime(b.used, a.used));

const WORKSPACE_ID = /^ws_[0-9a-f]{16}$/;

// Whether a path is in a copy AgentBus made: a copy is kept in a folder named by
// its workspace's id, wherever its data folder is.
const inCopy = (path: string) => path.split('/').some((p) => WORKSPACE_ID.test(p));

// The whole path of each folder a session already read names, by reference.
// Never a copy's, and never one whose last part is not the folder's name.
export function folderPaths(sessions: Pick<SessionSummary, 'folder' | 'folder_ref'>[], folders: FolderInfo[]): Map<string, string> {
  const names = new Map(folders.map((f) => [f.ref, f.name]));
  const out = new Map<string, string>();
  for (const { folder, folder_ref: ref } of sessions) {
    if (!folder || !ref || out.has(ref) || inCopy(folder)) continue;
    if (partsOf(folder).at(-1) === names.get(ref)) out.set(ref, folder);
  }
  return out;
}

const partsOf = (path: string) => path.split('/').filter(Boolean);

// What a folder is called among others: its name, and for two of one name as
// much of the path before it as tells them apart. Where no path is known, or the
// paths are one, as much of the end of its reference.
export function folderName(f: FolderInfo, among: FolderInfo[], paths: ReadonlyMap<string, string> | undefined): string {
  const same = among.filter((x) => x.name === f.name && x.ref !== f.ref);
  if (f.name && same.length === 0) return f.name;
  const mine = partsOf(paths?.get(f.ref) ?? '');
  const others = same.map((x) => partsOf(paths?.get(x.ref) ?? ''));
  for (let n = 2; n <= mine.length; n++) {
    const label = mine.slice(-n).join('/');
    if (others.every((o) => o.slice(-n).join('/') !== label)) return label;
  }
  let end = 4;
  while (end < f.ref.length && same.some((x) => x.ref.slice(-end) === f.ref.slice(-end))) end++;
  return `${f.name} · ${f.ref.slice(-end)}`;
}
