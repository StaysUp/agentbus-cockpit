// Browse and New folder in the New session dialog. Both only pick a folder:
// the path goes into the dialog's folder field, and the session starts from
// the dialog's own Start, as before.
//
// The folder may be on another machine, so that machine's runner does the
// work. POST /api/v0/folder-lists asks for one folder's child folders; POST
// /api/v0/folder-makes asks it to make a folder. Each answers 202 with a
// job, and GET /api/v0/folder-checks/{id} is read while it is checking,
// the way a typed folder is waited on. It ends listed, made or refused; a
// check read after 10 minutes reads refused, in its own words.
//
// Every API name this feature uses is here, so a change of shape is one edit.

import { request } from './http';

export const FOLDER_BROWSE_API = {
  list: '/api/v0/folder-lists',
  make: '/api/v0/folder-makes',
  check: (id: string) => `/api/v0/folder-checks/${encodeURIComponent(id)}`,
  // The check's state while the runner has not answered, and when refused.
  checking: 'checking',
  refused: 'refused',
} as const;

// One folder's child folders, as the machine's runner lists them.
export interface FolderListing {
  // The folder listed, absolute.
  path: string;
  // Its parent; absent at the root.
  parent?: string;
  // The home of the user the runner runs as.
  home: string;
  // The child folders' names.
  folders: string[];
  // The runner cut the names (at 5000).
  more?: boolean;
}

export interface BrowseHttp {
  baseUrl: string;
  headers: Record<string, string>;
  pollMs: number;
  timeoutMs: number;
}

type Check = Partial<FolderListing> & { state?: string; refused?: string };

// listFolder asks the machine's runner for a folder's child folders (no
// path: its home) and waits for the answer. It rejects with the service's
// reason when the runner or the service refuses.
export async function listFolder(http: BrowseHttp, req: { machine?: string; path?: string }): Promise<FolderListing> {
  const body: Record<string, string> = {};
  if (req.machine) body.machine = req.machine;
  if (req.path) body.path = req.path;
  const c = await checked(http, FOLDER_BROWSE_API.list, body);
  return {
    path: c.path ?? '',
    ...(c.parent ? { parent: c.parent } : {}),
    home: c.home ?? '',
    folders: Array.isArray(c.folders) ? [...c.folders].sort((a, b) => a.localeCompare(b)) : [],
    ...(c.more === true ? { more: true } : {}),
  };
}

// makeFolder asks the machine's runner to make the folder name inside path,
// and returns the new folder's path. It rejects with the service's reason.
export async function makeFolder(http: BrowseHttp, req: { machine?: string; path: string; name: string }): Promise<string> {
  const body: Record<string, string> = { path: req.path, name: req.name };
  if (req.machine) body.machine = req.machine;
  const c = await checked(http, FOLDER_BROWSE_API.make, body);
  return c.path || childPath(req.path, req.name);
}

// checked posts body to route, then reads the check it names until the
// runner has answered. A refused check rejects with its reason.
async function checked(http: BrowseHttp, route: string, body: Record<string, string>): Promise<Check> {
  const res = await request(`${http.baseUrl}${route}`, {
    method: 'POST',
    headers: { ...http.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await reasonOf(res));
  const { job: check } = (await res.json()) as { job?: string };
  if (!check) throw new Error('the service named no folder check');
  const deadline = Date.now() + http.timeoutMs;
  for (;;) {
    const r = await request(`${http.baseUrl}${FOLDER_BROWSE_API.check(check)}`, { headers: http.headers });
    if (!r.ok) throw new Error(await reasonOf(r));
    const c = (await r.json()) as Check;
    if (c.state !== FOLDER_BROWSE_API.checking) {
      if (c.state === FOLDER_BROWSE_API.refused || c.refused) throw new Error(c.refused || 'the machine refused; try again');
      return c;
    }
    if (Date.now() + http.pollMs > deadline) throw new Error('the machine did not answer in time; try again');
    await new Promise((done) => setTimeout(done, http.pollMs));
  }
}

// A child folder's path: the folder's path and the name.
export function childPath(path: string, name: string): string {
  return path.endsWith('/') ? `${path}${name}` : `${path}/${name}`;
}

// Why a new folder's name is refused before anything is sent, or null.
export function badFolderName(name: string): string | null {
  const n = name.trim();
  if (n === '') return 'Type a name for the folder.';
  if (n.includes('/')) return 'A folder name has no "/".';
  if (n === '.' || n === '..') return 'Pick another name.';
  return null;
}

async function reasonOf(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const body = JSON.parse(text);
    const msg = body?.error ?? body?.message;
    if (typeof msg === 'string' && msg) return msg;
  } catch {
    // Not JSON: use the text.
  }
  return text.trim() || `agentbus answered ${res.status}`;
}
