// AUD-012: an error of the screen's event handler is not called a malformed
// event, the stream goes on, and what the event would have changed is read
// again.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deliver, LiveDataSource } from '../data/LiveDataSource';
import { CockpitEvent } from '../types';
import { ev, until } from './helpers';

const BASE = 'http://cockpit.test';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// An SSE body of these raw `data:` messages, then open until aborted.
function sse(messages: string[], signal?: AbortSignal | null): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const m of messages) controller.enqueue(enc.encode(`data: ${m}\n\n`));
      signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

const logged = (spy: { mock: { calls: unknown[][] } }): string[] => spy.mock.calls.map((c) => String(c[0]));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('an event handler that throws', () => {
  it('is said as such, not as a malformed event; the stream goes on, and the event is read again as a gap', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let streams = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = new URL(input);
        if (url.pathname === '/api/v0/sessions') return json({ store: 'st', seq: 1, sessions: [] });
        if (url.pathname === '/api/v0/events') {
          streams++;
          return sse(
            [
              JSON.stringify(ev({ seq: 2, session: 'abc', kind: 'turn.started', turn: 'T1' })),
              JSON.stringify(ev({ seq: 3, session: 'abc', kind: 'model.requested', turn: 'T1' })),
              '{not json',
              'null',
              JSON.stringify(ev({ seq: 4, session: 'abc', kind: 'turn.completed', turn: 'T1' })),
            ],
            init?.signal
          );
        }
        return json({}, 404);
      })
    );
    const got: CockpitEvent[] = [];
    const stop = new LiveDataSource({ baseUrl: BASE }).subscribe!((e) => {
      got.push(e);
      if (e.kind === 'model.requested') throw new Error('a bug in the screen');
    });
    await until(() => got.some((e) => e.kind === 'turn.completed'), 'the last event');
    stop();

    // Every good event reached the handler, and the one it failed on came
    // back as a gap that reads its session again.
    expect(got.map((e) => e.kind)).toEqual(['turn.started', 'model.requested', 'events.dropped', 'turn.completed']);
    expect(got[2]).toMatchObject({ session: 'abc', sessions: ['abc'] });
    expect(got[2].seq).toBeUndefined();
    // The handler's error by its own name; only the bad messages are malformed.
    const lines = logged(error);
    expect(lines.filter((l) => l.startsWith('Could not handle the model.requested event'))).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith('Malformed event in stream'))).toHaveLength(2);
    // The stream was not called interrupted, nor opened again.
    expect(logged(warn).some((l) => l.includes('interrupted'))).toBe(false);
    expect(streams).toBe(1);
  });

  it('names the session a turn.ended is of, or every session for an event of none', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const got: CockpitEvent[] = [];
    const failing = (kind: string) => (e: CockpitEvent) => {
      got.push(e);
      if (e.kind === kind) throw new Error('no');
    };
    deliver(failing('turn.ended'), ev({ kind: 'turn.ended', session: '', turn: 'T1', job_session: 'job' }));
    deliver(failing('settings.changed'), ev({ kind: 'settings.changed', session: '' }));
    expect(got.filter((e) => e.kind === 'events.dropped').map((e) => [e.sessions, e.all_sessions])).toEqual([
      [['job'], undefined],
      [undefined, true],
    ]);
  });

  it('stops at one gap: a handler that fails on it too is said, and nothing more', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const seen: string[] = [];
    const broken = (e: CockpitEvent) => {
      seen.push(e.kind);
      throw new Error('always');
    };
    deliver(broken, ev({ kind: 'turn.started', session: 'abc' }));
    deliver(broken, ev({ kind: 'events.dropped', session: '', all_sessions: true }));
    expect(seen).toEqual(['turn.started', 'events.dropped', 'events.dropped']);
    expect(logged(error)).toEqual([
      expect.stringMatching(/^Could not handle the turn\.started event/),
      expect.stringMatching(/^Could not read again what the turn\.started event/),
      expect.stringMatching(/^Could not handle the events\.dropped event/),
    ]);
  });
});
