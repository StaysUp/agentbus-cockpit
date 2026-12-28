// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, LIST_REFRESH_MS } from '../App';
import { Guard } from '../components/Guard';
import { CockpitEvent, DataSource, SessionSummary } from '../types';
import { click, ev, flush, liveReplay, render, rowSession, shownSession, untilAdvanced } from './helpers';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// React logs every error a boundary catches; each test says it expected them.
function quietErrors() {
  return vi.spyOn(console, 'error').mockImplementation(() => undefined);
}

// Two sessions; the newer one, opened first, comes from the service with a
// title that is not text.
function oneBadSession(): DataSource {
  const { source } = liveReplay([
    ev({ seq: 1, session: 'good', kind: 'session.registered', agent: 'claude', folder: '/w' }),
    ev({ seq: 2, session: 'good', kind: 'turn.started', turn: 'T0', exchange: 'x0', text: 'fine prompt' }),
    ev({ seq: 3, session: 'bad', kind: 'session.registered', agent: 'claude', folder: '/w' }),
    ev({ seq: 4, session: 'bad', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'odd prompt' }),
  ]);
  delete source.subscribe;
  const read = source.getSessions;
  source.getSessions = async () =>
    (await read()).map((s): SessionSummary => (s.id === 'bad' ? { ...s, title: { text: 'odd' } as unknown as string } : s));
  return source;
}

describe('Guard', () => {
  it('one malformed session fails its own row and column, and the rest of the cockpit stays', async () => {
    const logged = quietErrors();
    const r = await render(<App dataSource={oneBadSession()} />);
    await flush();
    await flush();

    // The cockpit is drawn: both rows are listed, the bad one as its error.
    const rows = Array.from(r.container.querySelectorAll('#sessions .sess'));
    expect(rows.map(rowSession)).toEqual(['bad', 'good']);
    expect(rows[0].querySelector('.guard')?.textContent).toMatch(/^Could not show this: Objects are not valid as a React child/);
    expect(rows[1].querySelector('.guard')).toBeNull();
    expect(rows[1].textContent).toContain('fine prompt');

    // The bad session, opened first, fails the conversation column alone.
    expect(r.container.querySelector('#convo .guard')).not.toBeNull();
    expect(logged).toHaveBeenCalled();

    // Opening the other session draws the column again, with that session.
    await click(rows[1]);
    await flush();
    expect(shownSession(r.container)).toBe('good');
    expect(r.container.querySelector('#convo .guard')).toBeNull();
    expect(r.container.querySelector('#convo')?.textContent).toContain('fine prompt');
  });

  it("a row whose facts cannot be worked out (a cost that is text) fails that row alone", async () => {
    quietErrors();
    const { source } = liveReplay([
      ev({ seq: 1, session: 'good', kind: 'session.registered', agent: 'claude', folder: '/w' }),
      ev({ seq: 2, session: 'good', kind: 'turn.started', turn: 'T0', exchange: 'x0', text: 'fine prompt' }),
      ev({ seq: 3, session: 'bad', kind: 'session.registered', agent: 'claude', folder: '/w' }),
      ev({ seq: 4, session: 'bad', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'odd prompt' }),
    ]);
    delete source.subscribe;
    const read = source.getSessions;
    source.getSessions = async () => (await read()).map((s) => (s.id === 'bad' ? { ...s, cost_usd: '1' as unknown as number } : s));
    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();
    const rows = Array.from(r.container.querySelectorAll('#sessions .sess'));
    expect(rows.map(rowSession)).toEqual(['bad', 'good']);
    expect(rows[0].querySelector('.guard')?.textContent).toMatch(/toFixed/);
    expect(rows[1].textContent).toContain('fine prompt');
  });

  it('a row and its column are drawn again when the list is read again, right this time', async () => {
    vi.useFakeTimers();
    quietErrors();
    const { source } = liveReplay([
      ev({ seq: 1, session: 'one', kind: 'session.registered', agent: 'claude', folder: '/w' }),
      ev({ seq: 2, session: 'one', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'the prompt' }),
    ]);
    let broken = true;
    const read = source.getSessions;
    source.getSessions = async () => (await read()).map((s) => (broken ? { ...s, title: { text: 'odd' } as unknown as string } : s));
    // The stream's snapshot is the list as getSessions reads it.
    let emit: (e: CockpitEvent) => void = () => undefined;
    source.subscribe = (cb, onSnapshot) => {
      emit = cb;
      source.getSessions().then((list) => onSnapshot?.(list));
      return () => undefined;
    };
    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();
    expect(r.container.querySelector('#sessions .sess .guard')).not.toBeNull();
    expect(r.container.querySelector('#convo .guard')).not.toBeNull();

    // An event makes the cockpit read the list again, and the record comes
    // back right: both are drawn, with no Try again.
    broken = false;
    await act(async () => emit(ev({ seq: 3, session: 'one', kind: 'session.renamed', title: 'the prompt' })));
    await untilAdvanced(() => r.container.querySelector('.guard') === null, 'the corrected session drawn', LIST_REFRESH_MS);
    expect(r.container.querySelector('#sessions .sess')!.textContent).toContain('the prompt');
    expect(r.container.querySelector('#convo')!.textContent).toContain('the prompt');
  });

  it('a preview whose facts cannot be worked out fails the conversation, not the cockpit', async () => {
    quietErrors();
    const { source } = liveReplay([
      ev({ seq: 1, session: 'one', kind: 'session.registered', agent: 'claude', folder: '/w' }),
      ev({ seq: 2, session: 'one', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'the prompt' }),
    ]);
    delete source.subscribe;
    const read = source.getSessions;
    source.getSessions = async () => (await read()).map((s) => ({ ...s, workspace: 'ws1' }));
    // Unapplied, with no count and no file list.
    source.getWorkspaceChanges = async () => ({ session: 'one', isolated: true, unapplied: true, count: 0 }) as never;
    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();
    expect(r.container.querySelector('#convo .guard')?.textContent).toMatch(/length/);
    expect(r.container.querySelector('#sessions .sess')!.textContent).toContain('the prompt');
  });

  it('the panel, failed, keeps its close', async () => {
    quietErrors();
    const { source } = liveReplay([
      ev({ seq: 1, session: 's', kind: 'session.registered', agent: 'claude', folder: '/w' }),
      ev({ seq: 2, session: 's', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'hi' }),
      ev({ seq: 3, session: 's', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
      // A tool name that is not text: only the panel's Tools tab draws it.
      ev({ seq: 4, session: 's', kind: 'tool.requested', turn: 'T1', exchange: 'x1', tool_id: 't', tool_name: { bad: 1 } as never }),
      ev({ seq: 5, session: 's', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'ok' }),
    ]);
    delete source.subscribe;
    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();
    await click(r.container.querySelector('#convo .tb'));
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent === 'Tools'));
    expect(r.container.querySelector('#right .guard')).not.toBeNull();
    expect(r.container.querySelector('#convo .guard')).toBeNull();
    await click(r.container.querySelector('#right .p-close'));
    expect(r.container.querySelector('.panel-slot')!.hasAttribute('hidden')).toBe(true);
  });

  it('draws its part again on Try again, and when a reset key changes', async () => {
    quietErrors();
    let broken = true;
    const Part = () => {
      if (broken) throw new Error('bad record');
      return <p className="part">drawn</p>;
    };
    let setKey: (k: number) => void = () => undefined;
    const Host = () => {
      const [key, set] = useState(0);
      setKey = set;
      return (
        <Guard resetKeys={[key]}>
          <Part />
        </Guard>
      );
    };
    const r = await render(<Host />);
    expect(r.container.textContent).toBe('Could not show this: bad record Try again');

    // Still broken: Try again shows the error again.
    await click(r.container.querySelector('.guard button'));
    expect(r.container.querySelector('.guard')).not.toBeNull();

    broken = false;
    await click(r.container.querySelector('.guard button'));
    expect(r.container.querySelector('.part')?.textContent).toBe('drawn');

    // Broken again, then a new reset key once it is fixed.
    broken = true;
    await act(async () => setKey(1));
    await act(async () => setKey(2));
    expect(r.container.querySelector('.guard')).not.toBeNull();
    broken = false;
    await act(async () => setKey(3));
    expect(r.container.querySelector('.part')?.textContent).toBe('drawn');
  });
});
