import type { ApiTurn } from './jobs';

interface Snapshot {
  store?: string;
  seq?: number;
}

interface TurnPage extends Snapshot {
  turns?: ApiTurn[];
  next_before?: number | null;
}

interface LastRead extends Snapshot {
  nextBefore?: number;
  working: Map<string, ApiTurn>;
}

// Two sessions can have a turn with the same id.
function key(row: ApiTurn): string {
  return JSON.stringify([row.session, row.id]);
}

// GET /turns/{id} also carries text and call failures. Keep only list fields.
function listRow({ prompt, reply, replies, output, failed_calls, ...row }: ApiTurn & { failed_calls?: unknown }): ApiTurn {
  return row;
}

// One reader per queue. The newest page is shown in full. An older turn
// stays on the list only while it is working.
export function createActiveTurns(
  readPage: (before?: number) => Promise<TurnPage>,
  readTurn: (row: ApiTurn) => Promise<(Snapshot & { turn: ApiTurn }) | null>
): () => Promise<ApiTurn[]> {
  let last: LastRead | undefined;

  async function read(): Promise<ApiTurn[]> {
    const first = await readPage();
    const { store, seq } = first;
    const previous = last?.store === store ? last : undefined;
    if (previous?.seq !== undefined && seq !== undefined && seq < previous.seq) {
      throw new Error('Sequence went backwards while reading turns');
    }

    // A complete first page needs no lookups. Without seq, walk only as
    // far as the first page of the last successful read of the same store.
    let stopBefore: number | undefined;
    if (first.next_before != null && previous) {
      stopBefore = seq === undefined || previous.seq === undefined ? previous.nextBefore : previous.seq + 1;
    }
    const missing = new Map(stopBefore === undefined ? undefined : previous?.working);
    const rows = new Map<string, ApiTurn>();
    const working = new Map<string, ApiTurn>();

    let latest = seq;
    function checkSnapshot(data: Snapshot) {
      if (data.store !== store) throw new Error('Store changed while reading turns');
      if (data.seq === latest) return;
      if (data.seq === undefined || latest === undefined) throw new Error('Sequence marker changed while reading turns');
      if (data.seq < latest) throw new Error('Sequence went backwards while reading turns');
      latest = data.seq;
    }

    let page = first;
    let before: number | undefined;
    for (;;) {
      for (const row of page.turns ?? []) {
        const head = before === undefined;
        if (!head && row.state !== 'working' && !missing.size) continue;
        const k = key(row);
        missing.delete(k);
        if (rows.has(k)) continue;
        if (head) rows.set(k, row);
        if (row.state === 'working') working.set(k, listRow(row));
      }

      // A filtered page can be empty. Only the cursor says how far we got.
      // before is exclusive: every start still to come is below it.
      const next = page.next_before;
      if (next == null) break;
      if (!Number.isSafeInteger(next) || next < 1 || (before !== undefined && next >= before)) {
        throw new Error('Invalid next_before while reading turns');
      }
      if (stopBefore !== undefined && next <= stopBefore) break;
      before = next;
      page = await readPage(before);
      checkSnapshot(page);
    }

    // A turn can finish without moving back onto the newest page.
    for (const [k, old] of missing) {
      const data = await readTurn(old);
      if (data === null) continue;
      checkSnapshot(data);
      if (key(data.turn) !== k) throw new Error('Unexpected turn while refreshing the queue');
      const row = data.turn;
      if (row.state === 'working') working.set(k, listRow(row));
    }
    for (const [k, row] of working) if (!rows.has(k)) rows.set(k, row);

    // Commit together, only after every read succeeded. Starts during the
    // scan belong to the next refresh, even if a later page saw a higher seq.
    const nextBefore = first.next_before ?? undefined;
    const valid = seq === undefined ? nextBefore !== undefined : Number.isSafeInteger(seq) && seq >= 0;
    last = valid ? { store, seq, nextBefore, working } : undefined;
    return [...rows.values()];
  }

  // Overlapping refreshes must not overwrite one another's progress.
  let ready = Promise.resolve();
  return () => {
    const result = ready.then(read);
    ready = result.then(() => {}, () => {});
    return result;
  };
}
