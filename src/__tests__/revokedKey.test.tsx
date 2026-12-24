// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Cockpit } from '../Cockpit';
import { KEY_REVOKED } from '../data/connection';
import { TurnsClient } from '../data/jobs';
import { POLL_MS, useQueue } from '../data/useJobs';
import { HIDDEN_POLL_MS } from '../data/useHiddenTurnWatch';
import { STREAM_HIDDEN_MS } from '../data/useTabShown';
import { TURN_END_POLL_MS } from '../App';
import { click, ev, flush, render, unmountAll } from './helpers';

const ADDR = 'http://127.0.0.1:8787';
const TOKEN = 'tok-live-99';
const NEW_TOKEN = 'tok-fresh-100';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function controlledStream(signal?: AbortSignal | null) {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      ctrl = controller;
      signal?.addEventListener('abort', () => {
        try {
          controller.error(new DOMException('aborted', 'AbortError'));
        } catch {
          // Already closed.
        }
      });
    },
  });
  return {
    response: new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    close: () => {
      try {
        ctrl.close();
      } catch {
        // Already closed.
      }
    },
  };
}

const summary = {
  id: 'live-abc',
  agent: 'claude',
  folder: '/w',
  started: '2026-11-05T09:00:00Z',
  last: '2026-11-05T09:10:00Z',
  open: true,
  turns: 1,
  state: 'working',
  usage: { input_tokens: 1, output_tokens: 1 },
};

const turnRow = {
  id: 'T1',
  session: 'live-abc',
  agent: 'claude',
  folder: '/w',
  started_seq: 2,
  started: '2026-11-05T09:00:01Z',
  state: 'running',
  usage: null,
  cost_usd: 0,
  cost_complete: false,
};

const turnEvents = [
  ev({ seq: 2, session: 'live-abc', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'live prompt' }),
  ev({ seq: 3, session: 'live-abc', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
];

async function type(el: Element | null, value: string) {
  if (!el) throw new Error('no input');
  const input = el as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit(container: HTMLElement) {
  const form = container.querySelector('form.connect');
  if (!form) throw new Error('no connect form');
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  for (let i = 0; i < 6; i++) await flush();
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Revoked API key mid-session (#99)', () => {
  it('useQueue stops the 2 s timer on 401 (turns or ons), while a 503 keeps polling', async () => {
    vi.useFakeTimers();
    let turnStatus = 200;
    let onsStatus = 200;
    let calls = 0;
    let onsCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === '/api/v0/ons') {
          onsCalls++;
          if (onsStatus !== 200) return json({ error: 'a valid bearer token is required' }, onsStatus);
          return json({ ons: [] });
        }
        calls++;
        if (turnStatus !== 200) {
          return json({ error: turnStatus === 401 ? 'a valid bearer token is required' : 'busy' }, turnStatus);
        }
        return json({ store: 'st_1', seq: 1, turns: [], next_before: null });
      })
    );

    let triggerRefresh: (() => void) | undefined;
    const Harness: React.FC<{ src: TurnsClient }> = ({ src }) => {
      const q = useQueue(src);
      triggerRefresh = q?.refresh;
      return <div data-err={q?.error ?? ''} />;
    };

    // 503 keeps polling.
    const r503 = await render(<Harness src={new TurnsClient(ADDR, TOKEN)} />);
    await flush();
    expect(calls).toBe(1);
    turnStatus = 503;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    await flush();
    expect(calls).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    await flush();
    expect(calls).toBe(3);
    r503.unmount();

    // 401 on /turns stops the 2 s timer and ignores refresh().
    calls = 0;
    turnStatus = 200;
    const r401 = await render(<Harness src={new TurnsClient(ADDR, TOKEN)} />);
    await flush();
    expect(calls).toBe(1);
    turnStatus = 401;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    await flush();
    expect(calls).toBe(2);
    const onsAfterTurns401 = onsCalls;
    await act(async () => {
      triggerRefresh?.();
      await vi.advanceTimersByTimeAsync(10 * POLL_MS);
    });
    await flush();
    expect(calls).toBe(2);
    expect(onsCalls).toBe(onsAfterTurns401);
    r401.unmount();

    // 401 on /ons also stops the 2 s timer even if /turns returned 200.
    calls = 0;
    turnStatus = 200;
    onsStatus = 200;
    const rOns401 = await render(<Harness src={new TurnsClient(ADDR, TOKEN)} />);
    await flush();
    expect(calls).toBe(1);
    onsStatus = 401;
    const onsBefore401 = onsCalls;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    await flush();
    // The ons are read on their own timer: their 401 may come before the
    // next read of /turns, which is then never sent.
    const afterOns401 = calls;
    expect(afterOns401).toBeLessThanOrEqual(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * POLL_MS);
    });
    await flush();
    expect(calls).toBe(afterOns401);
    expect(onsCalls).toBe(onsBefore401 + 1);
    rOns401.unmount();
  });

  it('Cockpit returns to the connect screen, clears sessionStorage, and stops all timers on mid-session 401', async () => {
    vi.useFakeTimers();
    let validToken = TOKEN;
    const calls: string[] = [];
    const streams: ReturnType<typeof controlledStream>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = new URL(input);
        calls.push(`${url.pathname}${url.search}`);
        const auth = new Headers(init?.headers).get('Authorization');
        if (auth !== `Bearer ${validToken}`) return json({ error: 'a valid bearer token is required' }, 401);
        if (url.pathname === '/api/v0/sessions') return json({ store: 'st_1', seq: 5, sessions: [summary] });
        if (url.pathname === '/api/v0/events') {
          const s = controlledStream(init?.signal);
          streams.push(s);
          return s.response;
        }
        if (url.pathname === '/api/v0/turns' && url.searchParams.get('session') === 'live-abc') {
          return json({ store: 'st_1', seq: 5, turns: [turnRow], next_before: null });
        }
        if (url.pathname === '/api/v0/turns') return json({ store: 'st_1', seq: 5, turns: [turnRow], next_before: null });
        if (url.pathname === '/api/v0/ons') return json({ ons: [] });
        if (/^\/api\/v0\/turns\/[^/]+$/.test(url.pathname)) {
          return json({ store: 'st_1', seq: 5, turn: { ...turnRow, prompt: 'live prompt' } });
        }
        if (url.pathname === '/api/v0/sessions/live-abc/events') {
          return json({ store: 'st_1', events: turnEvents, next_after: null });
        }
        return json({}, 404);
      })
    );

    const r = await render(<Cockpit />);
    await type(r.container.querySelector('input[name="token"]'), TOKEN);
    await submit(r.container);

    expect(r.container.querySelector('form.connect')).toBeNull();
    expect(sessionStorage.getItem('agentbus.token')).toBe(TOKEN);

    // Revoke the key while the session is open and drop the in-flight stream.
    validToken = NEW_TOKEN;
    for (const s of streams) s.close();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    for (let i = 0; i < 6; i++) await flush();

    // Connect screen is shown with KEY_REVOKED and no "Disconnected · reconnecting…" status.
    expect(r.container.querySelector('form.connect')).not.toBeNull();
    expect(r.container.querySelector('.connect-error')?.textContent).toBe(KEY_REVOKED.replace(/`/g, ''));
    expect(r.container.querySelector('.connect-error code')?.textContent).toBe('agentbus open');
    expect(r.container.textContent).not.toContain('Disconnected · reconnecting…');
    expect(sessionStorage.getItem('agentbus.token')).toBeNull();
    expect(sessionStorage.getItem('agentbus.address')).toBeNull();

    // Advancing well past POLL_MS, TURN_END_POLL_MS, HIDDEN_POLL_MS, and retryMaxMs (30s) makes no new fetch calls.
    const countAfterRevoke = calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.max(POLL_MS, TURN_END_POLL_MS, HIDDEN_POLL_MS, 60_000) * 2);
    });
    await flush();
    expect(calls.length).toBe(countAfterRevoke);

    // Signing back in with a fresh key clears the error and restores the live session.
    await type(r.container.querySelector('input[name="token"]'), NEW_TOKEN);
    await submit(r.container);
    expect(r.container.querySelector('form.connect')).toBeNull();
    expect(sessionStorage.getItem('agentbus.token')).toBe(NEW_TOKEN);
    r.unmount();
  });

  it('two concurrent in-flight 401 responses (and a late 200) in Cockpit show the connect screen once and schedule no further requests', async () => {
    vi.useFakeTimers();
    let holdNext = false;
    const held: { path: string; resolve: (res: Response) => void }[] = [];
    const calls: string[] = [];
    const streams: ReturnType<typeof controlledStream>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string, init?: RequestInit) => {
        const url = new URL(input);
        calls.push(`${url.pathname}${url.search}`);
        if (
          holdNext &&
          (url.pathname === '/api/v0/events' ||
            url.pathname === '/api/v0/ons' ||
            (url.pathname === '/api/v0/turns' && !url.searchParams.has('session')))
        ) {
          return new Promise<Response>((resolve) => {
            held.push({ path: url.pathname, resolve });
          });
        }
        if (url.pathname === '/api/v0/sessions') return Promise.resolve(json({ store: 'st_1', seq: 5, sessions: [summary] }));
        if (url.pathname === '/api/v0/events') {
          const s = controlledStream(init?.signal);
          streams.push(s);
          return Promise.resolve(s.response);
        }
        if (url.pathname === '/api/v0/turns') {
          return Promise.resolve(json({ store: 'st_1', seq: 5, turns: [turnRow], next_before: null }));
        }
        if (url.pathname === '/api/v0/ons') return Promise.resolve(json({ ons: [] }));
        if (/^\/api\/v0\/turns\/[^/]+$/.test(url.pathname)) {
          return Promise.resolve(json({ store: 'st_1', seq: 5, turn: { ...turnRow, prompt: 'live prompt' } }));
        }
        if (url.pathname === '/api/v0/sessions/live-abc/events') {
          return Promise.resolve(json({ store: 'st_1', events: turnEvents, next_after: null }));
        }
        return Promise.resolve(json({}, 404));
      })
    );

    const r = await render(<Cockpit />);
    await type(r.container.querySelector('input[name="token"]'), TOKEN);
    await submit(r.container);
    expect(r.container.querySelector('form.connect')).toBeNull();

    // Hold the stream reconnect (/events), queue poll (/turns), and /ons in flight at once.
    holdNext = true;
    for (const s of streams) s.close();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    await flush();

    const paths = held.map((h) => h.path);
    expect(paths).toContain('/api/v0/events');
    expect(paths).toContain('/api/v0/turns');
    expect(paths).toContain('/api/v0/ons');

    // First two resolve with 401, third resolves late with 200.
    expect(r.container.querySelectorAll('.connect-error')).toHaveLength(0);
    await act(async () => {
      for (const h of held) {
        if (h.path === '/api/v0/ons') h.resolve(json({ ons: [] }, 200));
        else h.resolve(json({ error: 'a valid bearer token is required' }, 401));
      }
    });
    for (let i = 0; i < 6; i++) await flush();

    expect(r.container.querySelectorAll('form.connect')).toHaveLength(1);
    expect(r.container.querySelectorAll('.connect-error')).toHaveLength(1);
    expect(r.container.querySelector('.connect-error')?.textContent).toBe(KEY_REVOKED.replace(/`/g, ''));
    expect(sessionStorage.getItem('agentbus.token')).toBeNull();

    const countAfterBoth401 = calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    await flush();
    expect(calls.length).toBe(countAfterBoth401);
    r.unmount();
  });

  it('a 401 from the turn-end poll cancels the poll and prompts sign-in', async () => {
    vi.useFakeTimers();
    let revokeTurnPoll = false;
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = new URL(input);
        calls.push(`${url.pathname}${url.search}`);
        if (revokeTurnPoll && /^\/api\/v0\/turns\/[^/]+$/.test(url.pathname)) {
          return json({ error: 'a valid bearer token is required' }, 401);
        }
        if (url.pathname === '/api/v0/sessions') return json({ store: 'st_1', seq: 5, sessions: [summary] });
        if (url.pathname === '/api/v0/events') return controlledStream(init?.signal).response;
        if (url.pathname === '/api/v0/turns' && url.searchParams.get('session') === 'live-abc') {
          return json({ store: 'st_1', seq: 5, turns: [turnRow], next_before: null });
        }
        if (/^\/api\/v0\/turns\/[^/]+$/.test(url.pathname)) {
          return json({ store: 'st_1', seq: 5, turn: { ...turnRow, prompt: 'live prompt' } });
        }
        if (url.pathname === '/api/v0/sessions/live-abc/events') {
          return json({ store: 'st_1', events: turnEvents, next_after: null });
        }
        return json({}, 404);
      })
    );

    const r = await render(<Cockpit />);
    await type(r.container.querySelector('input[name="token"]'), TOKEN);
    await submit(r.container);
    expect(r.container.querySelector('form.connect')).toBeNull();

    // Stream stays open and service has no queue (404): only the turn-end poll runs.
    revokeTurnPoll = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TURN_END_POLL_MS);
    });
    for (let i = 0; i < 6; i++) await flush();

    expect(r.container.querySelector('form.connect')).not.toBeNull();
    expect(r.container.querySelector('.connect-error')?.textContent).toBe(KEY_REVOKED.replace(/`/g, ''));
    expect(sessionStorage.getItem('agentbus.token')).toBeNull();

    const countAfter = calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * TURN_END_POLL_MS);
    });
    await flush();
    expect(calls.length).toBe(countAfter);
    r.unmount();
  });

  it('a 401 while the tab is hidden stops the hidden-tab watch and prompts sign-in', async () => {
    vi.useFakeTimers();
    let validToken = TOKEN;
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = new URL(input);
        calls.push(`${url.pathname}${url.search}`);
        const auth = new Headers(init?.headers).get('Authorization');
        if (auth !== `Bearer ${validToken}`) return json({ error: 'a valid bearer token is required' }, 401);
        if (url.pathname === '/api/v0/sessions') return json({ store: 'st_1', seq: 5, sessions: [summary] });
        if (url.pathname === '/api/v0/events') return controlledStream(init?.signal).response;
        if (url.pathname === '/api/v0/turns' && url.searchParams.get('session') === 'live-abc') {
          return json({ store: 'st_1', seq: 5, turns: [{ ...turnRow, state: 'finished', ended: '2026-11-05T09:00:05Z' }], next_before: null });
        }
        if (/^\/api\/v0\/turns\/[^/]+$/.test(url.pathname)) {
          return json({ store: 'st_1', seq: 5, turn: { ...turnRow, state: 'finished', prompt: 'live prompt' } });
        }
        if (url.pathname === '/api/v0/sessions/live-abc/events') {
          return json({ store: 'st_1', events: turnEvents, next_after: null });
        }
        return json({}, 404);
      })
    );

    const r = await render(<Cockpit />);
    await type(r.container.querySelector('input[name="token"]'), TOKEN);
    await submit(r.container);
    expect(r.container.querySelector('form.connect')).toBeNull();

    // Hide the tab long enough for useTabShown to release the stream and start useHiddenTurnWatch.
    await act(async () => {
      setVisibility('hidden');
      await vi.advanceTimersByTimeAsync(STREAM_HIDDEN_MS);
    });
    await flush();

    // Revoke the key while hidden; the next hidden-tab poll returns 401.
    validToken = NEW_TOKEN;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS);
    });
    for (let i = 0; i < 6; i++) await flush();

    expect(r.container.querySelector('form.connect')).not.toBeNull();
    expect(r.container.querySelector('.connect-error')?.textContent).toBe(KEY_REVOKED.replace(/`/g, ''));
    expect(sessionStorage.getItem('agentbus.token')).toBeNull();

    const countAfter = calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * HIDDEN_POLL_MS);
    });
    await flush();
    expect(calls.length).toBe(countAfter);
    r.unmount();
  });

  it('a late 401 after manual Disconnect does not show the revoked-key error', async () => {
    vi.useFakeTimers();
    let holdQueue = false;
    let resolveQueue: ((res: Response) => void) | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string, init?: RequestInit) => {
        const url = new URL(input);
        if (holdQueue && url.pathname === '/api/v0/turns' && !url.searchParams.has('session')) {
          return new Promise<Response>((resolve) => {
            resolveQueue = resolve;
          });
        }
        if (url.pathname === '/api/v0/sessions') return Promise.resolve(json({ store: 'st_1', seq: 5, sessions: [summary] }));
        if (url.pathname === '/api/v0/events') return Promise.resolve(controlledStream(init?.signal).response);
        if (url.pathname === '/api/v0/turns') return Promise.resolve(json({ store: 'st_1', seq: 5, turns: [], next_before: null }));
        if (url.pathname === '/api/v0/ons') return Promise.resolve(json({ ons: [] }));
        return Promise.resolve(json({}, 404));
      })
    );

    const r = await render(<Cockpit />);
    await type(r.container.querySelector('input[name="token"]'), TOKEN);
    await submit(r.container);
    expect(r.container.querySelector('form.connect')).toBeNull();

    holdQueue = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    await flush();
    expect(resolveQueue).not.toBeNull();

    // User manually disconnects while the queue poll is still in flight.
    await click(r.container.querySelector('button.disconnect'));
    expect(r.container.querySelector('form.connect')).not.toBeNull();
    expect(r.container.querySelector('.connect-error')).toBeNull();

    // The stale in-flight poll returns 401 afterwards: connect screen stays clean.
    await act(async () => {
      resolveQueue!(json({ error: 'a valid bearer token is required' }, 401));
    });
    await flush();
    expect(r.container.querySelector('.connect-error')).toBeNull();
    r.unmount();
  });
});
