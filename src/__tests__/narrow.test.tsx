// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { click, ev, flush, jsonl, render, unmountAll, untilPopstate } from './helpers';

// Two sessions, each with one finished turn.
function source() {
  const evs = ['a', 'b'].flatMap((s) => [
    ev({ session: s, kind: 'session.registered', agent: 'claude', folder: '/w' }),
    ev({ session: s, kind: 'turn.started', turn: `T-${s}`, exchange: `x-${s}`, text: `prompt ${s}` }),
    ev({ session: s, kind: 'model.requested', turn: `T-${s}`, exchange: `x-${s}` }),
    ev({ session: s, kind: 'model.responded', turn: `T-${s}`, exchange: `x-${s}`, status: 200, text: `reply ${s}` }),
    ev({ session: s, kind: 'turn.completed', turn: `T-${s}`, exchange: `x-${s}`, outcome: 'finished' }),
  ]);
  return new ReplayDataSource(jsonl(evs));
}

// A window as wide as `narrow` says: matchMedia answers the cockpit's one query.
function setNarrow(narrow: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: narrow && query === '(max-width: 900px)',
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

// The browser's Back: jsdom sends popstate on a later task.
async function browserBack() {
  await untilPopstate(() => act(async () => window.history.back()), 'the popstate of Back');
}

const app = (c: HTMLElement) => c.querySelector('#app') as HTMLElement;
const column = (c: HTMLElement) => app(c).dataset.column;

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(() => {
  unmountAll();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe('narrow screen: one column at a time', () => {
  it('opens Sessions, then the conversation, then the turn, and back buttons and browser Back step back', async () => {
    setNarrow(true);
    const r = await render(<App dataSource={source()} />);
    await flush();
    await flush();
    const c = r.container;
    expect(column(c)).toBe('sessions');
    // Every card is a button, the one open before included.
    const cards = c.querySelectorAll('#sessions [data-session]');
    expect(cards).toHaveLength(2);

    await click(cards[1]);
    await flush();
    expect(column(c)).toBe('convo');
    expect(window.history.state).toEqual({ column: 'convo' });
    expect(window.location.pathname).toBe('/');

    await click(c.querySelector('#convo .tb.pick'));
    await flush();
    expect(column(c)).toBe('turn');
    expect(app(c).classList.contains('panel')).toBe(true);
    expect(window.history.state).toEqual({ column: 'turn' });

    // The panel's back button is the browser's Back.
    await untilPopstate(() => click(c.querySelector('#p-head .col-back')), 'the popstate of the back button');
    expect(column(c)).toBe('convo');
    expect(app(c).classList.contains('panel')).toBe(false);

    // Forward again, then the browser's own Back twice.
    await click(c.querySelector('#convo .tb.pick'));
    await flush();
    expect(column(c)).toBe('turn');
    await browserBack();
    expect(column(c)).toBe('convo');
    await browserBack();
    expect(column(c)).toBe('sessions');

    // The conversation's back button goes to Sessions.
    await click(c.querySelectorAll('#sessions [data-session]')[0]);
    await flush();
    expect(column(c)).toBe('convo');
    await untilPopstate(() => click(c.querySelector('#c-head .col-back')), 'the popstate of the back button');
    expect(column(c)).toBe('sessions');
  });

  it('Esc closes the turn column as Back does', async () => {
    setNarrow(true);
    const r = await render(<App dataSource={source()} />);
    await flush();
    await flush();
    const c = r.container;
    await click(c.querySelectorAll('#sessions [data-session]')[0]);
    await flush();
    await click(c.querySelector('#convo .tb.pick'));
    await flush();
    expect(column(c)).toBe('turn');
    await untilPopstate(
      () =>
        act(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        }),
      'the popstate of Esc'
    );
    expect(column(c)).toBe('convo');
    expect(window.history.state).toEqual({ column: 'convo' });
  });

  it('shows Agents as a menu that closes on a pick, on the backdrop or on Esc', async () => {
    setNarrow(true);
    const r = await render(<App dataSource={source()} />);
    await flush();
    const c = r.container;
    expect(app(c).classList.contains('agents-open')).toBe(false);
    await click(c.querySelector('#sessions .agents-menu'));
    expect(app(c).classList.contains('agents-open')).toBe(true);
    await click(c.querySelector('.agents-scrim'));
    expect(app(c).classList.contains('agents-open')).toBe(false);
    await click(c.querySelector('#sessions .agents-menu'));
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(app(c).classList.contains('agents-open')).toBe(false);
  });

  it('from Call level, the panel back button steps up to its Turn instead of closing the panel', async () => {
    setNarrow(true);
    const r = await render(<App dataSource={source()} />);
    await flush();
    await flush();
    const c = r.container;

    await click(c.querySelector('#sessions [data-session]'));
    await flush();
    expect(column(c)).toBe('convo');

    await click(c.querySelector('#convo .tb.pick'));
    await flush();
    expect(column(c)).toBe('turn');

    const modelTab = Array.from(c.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent?.startsWith('Model calls'));
    await click(modelTab!);
    await click(c.querySelector('#d-body tr.ev'));
    await click(c.querySelector('#d-body .open-call'));
    await flush();
    expect(c.querySelector('#p-head .colhead-title')?.textContent).toContain('Call 1 of 1');

    const callBack = c.querySelector('#p-head .col-back');
    expect(callBack?.getAttribute('aria-label')).toBe('Back to Turn 1');
    expect(callBack?.textContent).toContain('Turn 1');

    await click(callBack);
    await flush();
    expect(column(c)).toBe('turn');
    expect(app(c).classList.contains('panel')).toBe(true);
    expect(c.querySelector('#p-head .colhead-title')?.textContent).toContain('Turn 1 of 1');

    const turnBack = c.querySelector('#p-head .col-back');
    expect(turnBack?.getAttribute('aria-label')).toBe('Back to Session');
    await untilPopstate(() => click(turnBack), 'the popstate of the back button');
    expect(column(c)).toBe('convo');
    expect(app(c).classList.contains('panel')).toBe(false);
  });
});

describe('wide screen', () => {
  it('adds no history entry: a session and a turn open in place, and × closes the panel', async () => {
    setNarrow(false);
    const r = await render(<App dataSource={source()} />);
    await flush();
    await flush();
    const c = r.container;
    const before = window.history.length;
    await click(c.querySelector('#sessions [data-session]'));
    await flush();
    await click(c.querySelector('#convo .tb.pick'));
    await flush();
    expect(app(c).classList.contains('panel')).toBe(true);
    expect(window.history.length).toBe(before);
    expect(window.history.state).toBeNull();
    await click(c.querySelector('#p-head .p-close'));
    expect(app(c).classList.contains('panel')).toBe(false);
  });
});
