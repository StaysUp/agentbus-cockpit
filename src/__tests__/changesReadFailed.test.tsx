// @vitest-environment jsdom
// The Changes bar when the changes cannot be read. The read is a job on the
// folder's machine: a busy or offline machine answers 504 or 503, and the
// service says to ask again. Until now nothing showed: no bar, no words, and
// no second read, so a turn's changes looked like none.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ApplyPreview, CockpitEvent } from '../types';
import { click, ev, flush, liveReplay, render, unmountAll } from './helpers';

afterEach(() => unmountAll());

const finished = [
  ev({ seq: 1, session: 'c1', kind: 'session.registered', agent: 'claude', folder: '/w' }),
  ev({ seq: 2, session: 'c1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'edit a.txt' }),
  ev({ seq: 3, session: 'c1', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
  ev({ seq: 4, session: 'c1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'done' }),
  ev({ seq: 5, session: 'c1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
];

function turnEnded(seq: number, turn: string): CockpitEvent {
  const { session: _none, ...e } = ev({ seq, kind: 'turn.ended', turn, state: 'completed', job_session: 'c1' });
  return e as CockpitEvent;
}

const preview: ApplyPreview = {
  session: 'c1',
  isolated: true,
  unapplied: true,
  turn: 'T1',
  turns: ['T1'],
  count: 2,
  files: [
    { path: 'a.txt', change: 'modified', added: 1, removed: 1, diff: '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-one\n+two\n' },
    { path: 'b.txt', change: 'added', added: 1, removed: 0, diff: '--- /dev/null\n+++ b/b.txt\n@@ -0,0 +1 @@\n+new\n' },
  ],
  conflicts: [],
};

// The live source's words for a 504 (LiveDataSource.getWorkspaceChanges).
const SLOW = 'The machine with this folder did not answer in 30 seconds.';
const NOT_READY = 'a turn of this workspace has not ended, so its changes are not ready yet; ask again once it ends (turn.ended)';

const withWorkspace = <T extends { id: string }>(list: T[]) => list.map((s) => ({ ...s, workspace: `ws_${s.id}`, sandbox: true }));

async function open(getWorkspaceChanges: (ws: string, fresh?: boolean) => Promise<ApplyPreview>) {
  const lr = liveReplay(finished, { getWorkspaceChanges });
  const source: typeof lr.source = {
    ...lr.source,
    getSessions: async () => withWorkspace(await lr.source.getSessions!()),
    subscribe: (cb, snap, st) => lr.source.subscribe!(cb, (sessions, c) => snap?.(withWorkspace(sessions), c), st),
  };
  const r = await render(<App dataSource={source} />);
  await flush();
  await flush();
  return { ...lr, r };
}

const bar = (c: HTMLElement) => c.querySelector('#c-reply .apply-bar') as HTMLElement | null;

describe('A Changes read that fails', () => {
  it('says so in the words given, and Try again reads again', async () => {
    let fail = true;
    const read = vi.fn(async (): Promise<ApplyPreview> => {
      if (fail) throw new Error(SLOW);
      return preview;
    });
    const { r } = await open(read);
    expect(bar(r.container)!.classList.contains('failed')).toBe(true);
    expect(bar(r.container)!.querySelector('.ab-text')!.textContent).toBe(`The changes could not be read: ${SLOW}`);
    fail = false;
    await click(bar(r.container)!.querySelector('.ab-review'));
    await flush();
    // A fresh read, as Refresh in the Changes panel.
    expect(read).toHaveBeenLastCalledWith('ws_c1', true);
    expect(bar(r.container)!.classList.contains('failed')).toBe(false);
    expect(bar(r.container)!.querySelector('.ab-text')!.textContent).toBe('2 files changed, not applied');
  });

  it('is replaced by the files once a later read works', async () => {
    let fail = true;
    const read = vi.fn(async (): Promise<ApplyPreview> => {
      if (fail) throw new Error(SLOW);
      return preview;
    });
    const { r, push } = await open(read);
    expect(bar(r.container)!.classList.contains('failed')).toBe(true);
    fail = false;
    await act(async () => push(turnEnded(6, 'T1')));
    await flush();
    expect(bar(r.container)!.querySelector('.ab-text')!.textContent).toBe('2 files changed, not applied');
  });
});

describe('What is not a failed read', () => {
  it('a turn not ended yet: nothing shows, its turn.ended reads again', async () => {
    const read = vi.fn(async (): Promise<ApplyPreview> => {
      throw Object.assign(new Error(NOT_READY), { status: 409 });
    });
    const { r } = await open(read);
    expect(bar(r.container)).toBeNull();
  });

  it('a read that fails while files are shown: the files stay', async () => {
    let fail = false;
    const read = vi.fn(async (): Promise<ApplyPreview> => {
      if (fail) throw new Error(SLOW);
      return preview;
    });
    const { r, push } = await open(read);
    fail = true;
    await act(async () => push(turnEnded(6, 'T1')));
    await flush();
    expect(bar(r.container)!.classList.contains('failed')).toBe(false);
    expect(bar(r.container)!.querySelector('.ab-text')!.textContent).toBe('2 files changed, not applied');
  });

  it('a closed copy: nothing to apply, nothing shows', async () => {
    const closed: ApplyPreview = { session: 'c1', isolated: false, unapplied: false, count: 0, files: [], conflicts: [] };
    const { r } = await open(vi.fn(async () => closed));
    expect(bar(r.container)).toBeNull();
  });
});
