// Browse and New folder in the New session dialog. Both only pick a folder:
// the path goes into the dialog's folder field, and the session starts from
// the dialog's own Start, as before.
//
// The folder may be on another machine, so that machine's runner does the
// work, as a machine action. POST /api/v0/machine-actions with kind
// folder.list asks for one folder's child folders; kind folder.make asks it
// to make a folder. Each answers 202 with the action's id, and GET
// /api/v0/machine-actions/{id} is read while it is queued. It ends done, with
// its answer under result, or refused; an action read after 10 minutes reads
// refused, in its own words.
//
// Every API name this feature uses is here, so a change of shape is one edit.

export const FOLDER_BROWSE_API = {
  actions: '/api/v0/machine-actions',
  action: (id: string) => `/api/v0/machine-actions/${encodeURIComponent(id)}`,
  list: 'folder.list',
  make: 'folder.make',
  // The action's state while the runner has not answered, and when refused.
  queued: 'queued',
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
  fetch?: typeof fetch;
}

// A machine action as GET /api/v0/machine-actions/{id} reads it: its answer
// sits under result.
interface Action {
  state?: string;
  refused?: string;
  result?: Partial<FolderListing>;
}

// listFolder asks the machine's runner for a folder's child folders (no
// path: its home) and waits for the answer. It rejects with the service's
// reason when the runner or the service refuses.
export async function listFolder(http: BrowseHttp, req: { machine?: string; path?: string }): Promise<FolderListing> {
  const input: Record<string, string> = {};
  if (req.path) input.path = req.path;
  const c = await acted(http, FOLDER_BROWSE_API.list, input, req.machine);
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
  const c = await acted(http, FOLDER_BROWSE_API.make, { path: req.path, name: req.name }, req.machine);
  return c.path || childPath(req.path, req.name);
}

// acted posts a machine action of kind with input, then reads it until the
// runner has answered, and returns its result. A refused action rejects
// with its reason.
async function acted(
  http: BrowseHttp,
  kind: string,
  input: Record<string, string>,
  machine?: string
): Promise<Partial<FolderListing>> {
  const doFetch = http.fetch ?? fetch;
  const controller = new AbortController();
  const { signal } = controller;
  const tooLate = new Error(kind === FOLDER_BROWSE_API.make
    ? 'the machine did not answer in time; the folder may already have been created. Check the folder list before trying again.'
    : 'the machine did not answer in time; try again');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let poll: ReturnType<typeof setTimeout> | undefined;
  // One deadline for the POST, all reads (including their bodies), and the
  // waits between reads. Aborting stops the HTTP request, not the action on
  // the machine. Race as well, so even a transport that ignores abort cannot
  // leave a busy dialog waiting, and a late answer cannot start another poll.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(tooLate);
      controller.abort();
    }, http.timeoutMs);
  });
  const run = async (): Promise<Partial<FolderListing>> => {
    const body: Record<string, unknown> = { kind, input };
    if (machine) body.machine = machine;
    const res = await doFetch(`${http.baseUrl}${FOLDER_BROWSE_API.actions}`, {
      method: 'POST',
      headers: { ...http.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (signal.aborted) throw tooLate;
    if (!res.ok) throw new Error(await reasonOf(res));
    const { id } = (await res.json()) as { id?: string };
    if (!id) throw new Error('the service named no machine action');
    while (!signal.aborted) {
      const r = await doFetch(`${http.baseUrl}${FOLDER_BROWSE_API.action(id)}`, { headers: http.headers, signal });
      if (signal.aborted) throw tooLate;
      if (!r.ok) throw new Error(await reasonOf(r));
      const a = (await r.json()) as Action;
      if (signal.aborted) throw tooLate;
      if (a.state !== FOLDER_BROWSE_API.queued) {
        if (a.state === FOLDER_BROWSE_API.refused || a.refused) throw new Error(a.refused || 'the machine refused; try again');
        return a.result ?? {};
      }
      await new Promise((done) => { poll = setTimeout(done, http.pollMs); });
    }
    throw tooLate;
  };
  try {
    return await Promise.race([run(), timeout]);
  } finally {
    clearTimeout(timer);
    clearTimeout(poll);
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
