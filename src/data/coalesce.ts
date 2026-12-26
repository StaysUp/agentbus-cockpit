// One read for many asks. A stream says a list changed far more often than the
// list needs reading: turn.completed comes many times in one turn, and each
// used to read every page of GET /api/v0/sessions again, a new read on top of
// the last. A read that took longer than the gap between events was dropped
// for the next, so a busy stream could keep the list from showing at all.
//
// Here an ask reads at once when no read has started for gapMs; otherwise one
// read starts gapMs after the last one started, for every ask made meanwhile.
// One read runs at a time: an ask while it runs is answered by one more read
// after it. Every ask is answered by a read that starts after it.
export interface Coalesced {
  ask(): void;
  // No read starts after this; one running ends as it would.
  stop(): void;
}

export function coalesce(read: () => Promise<void>, gapMs: number): Coalesced {
  let reading = false;
  let again = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // When the last read started; -Infinity before the first.
  let last = -Infinity;
  const run = () => {
    timer = null;
    if (stopped) return;
    reading = true;
    again = false;
    last = Date.now();
    read()
      .catch(() => undefined)
      .finally(() => {
        reading = false;
        if (again) start();
      });
  };
  const start = () => {
    if (stopped || timer) return;
    const wait = last + gapMs - Date.now();
    if (wait <= 0) run();
    else timer = setTimeout(run, wait);
  };
  return {
    ask() {
      if (reading) again = true;
      else start();
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
