// @vitest-environment jsdom
// Session-level delivery.refused events (e.g. cost cap reached) show once as a
// warning in the receiving conversation — both on open/reload and over the live
// stream — with no extra numbered turn.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { LiveDataSource } from '../data/LiveDataSource';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { CockpitEvent } from '../types';
import { ev, flush, render, shownSession, until } from './helpers';

const BASE = 'http://cockpit.test';
const CAP_REASON = 'cost cap reached: asked work spent $0.25 of $0.25 cap';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

interface FixtureOpts {
  initialRefusals?: CockpitEvent[];
  onStreamOpen?: (push: (e: CockpitEvent) => void) => void;
}

function makeFixture(opts: FixtureOpts = {}) {
  const refusalRequests: string[] = [];
  let pushEvent: ((e: CockpitEvent) => void) | null = null;
  const enc = new TextEncoder();

  const summary = {
    id: 'recv',
    agent: 'claude',
    client: 'claude-cli/2.1.318',
    folder: '/w',
    started: '2026-12-18T10:00:00Z',
    last: '2026-12-18T10:05:00Z',
    open: true,
    turns: 1,
    usage: { input_tokens: 10, output_tokens: 5 },
  };

  const turnRow = {
    id: 'T1',
    session: 'recv',
    agent: 'claude',
    folder: '/w',
    prompt: 'check the build',
    reply: 'Checking now.',
    started_seq: 2,
    started: '2026-12-18T10:00:00Z',
    ended: '2026-12-18T10:01:00Z',
    state: 'completed',
    model: 'claude-sonnet-4-5',
    model_calls: 1,
    usage: { input_tokens: 10, output_tokens: 5 },
  };

  const turnEvents = [
    ev({ seq: 2, session: 'recv', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'check the build', time: '2026-12-18T10:00:00Z' }),
    ev({ seq: 3, session: 'recv', kind: 'model.requested', turn: 'T1', exchange: 'x1', time: '2026-12-18T10:00:10Z' }),
    ev({ seq: 4, session: 'recv', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'Checking now.', time: '2026-12-18T10:00:20Z' }),
    ev({ seq: 5, session: 'recv', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished', time: '2026-12-18T10:01:00Z' }),
  ];

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const p = url.pathname;

    if (p === '/api/v0/events') {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          pushEvent = (e: CockpitEvent) => {
            controller.enqueue(enc.encode(`id: st/${e.seq ?? 99}\nevent: ${e.kind}\ndata: ${JSON.stringify(e)}\n\n`));
          };
          opts.onStreamOpen?.(pushEvent);
          init?.signal?.addEventListener('abort', () => {
            try {
              controller.error(new DOMException('aborted', 'AbortError'));
            } catch {
              // already closed
            }
          });
        },
      });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    if (p === '/api/v0/sessions') {
      return json({ store: 'st', seq: 10, sessions: [summary] });
    }
    if (p === '/api/v0/turns') {
      return json({ store: 'st', seq: 10, turns: [turnRow] });
    }
    if (p === '/api/v0/turns/T1') {
      return json(turnRow);
    }
    if (p === '/api/v0/sessions/recv/events') {
      if (url.searchParams.get('turn') === 'T1') {
        return json({ store: 'st', events: turnEvents });
      }
      if (url.searchParams.get('kind') === 'delivery.refused') {
        refusalRequests.push(url.pathname + url.search);
        return json({ store: 'st', events: opts.initialRefusals ?? [] });
      }
      return json({ store: 'st', events: [] });
    }
    if (p === '/api/v0/agents') return json({ agents: [] });
    if (p === '/api/v0/harnesses') return json({ harnesses: [] });
    if (p === '/api/v0/folders') return json({ folders: [] });
    if (p === '/api/v0/commands') return json({ commands: [] });
    if (p === '/api/v0/settings') return json({ settings: {} });
    return json({ error: `unhandled ${p}` }, 404);
  });

  vi.stubGlobal('fetch', fetchMock);
  return {
    refusalRequests,
    push: (e: CockpitEvent) => {
      if (!pushEvent) throw new Error('stream not open yet');
      pushEvent(e);
    },
  };
}

const refusalEvent = (overrides: Partial<CockpitEvent> = {}): CockpitEvent => ({
  id: 'dr_on1_T_asked',
  seq: 11,
  kind: 'delivery.refused',
  time: '2026-12-18T10:02:00Z',
  session: 'recv',
  error: CAP_REASON,
  origin: { kind: 'result', session: 'worker', turn: 'T_asked' },
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('cost-cap delivery refusals in conversation', () => {
  it('shows a recorded delivery.refused warning on open and keeps it after reload with no extra numbered turn', async () => {
    const fx = makeFixture({ initialRefusals: [refusalEvent()] });
    const r = await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 'tok' })} />);

    await until(
      () => shownSession(r.container) === 'recv' && (r.container.querySelector('#convo')?.textContent ?? '').includes(CAP_REASON),
      'delivery.refused warning in conversation on open'
    );

    expect(fx.refusalRequests.length).toBeGreaterThanOrEqual(1);
    const warnings = r.container.querySelectorAll('#convo .delivery-refusal');
    expect(warnings.length).toBe(1);
    expect(warnings[0].textContent).toContain(CAP_REASON);
    // Only the one real turn is numbered; the refusal adds no extra turn.
    expect(r.container.querySelectorAll('#convo .tb:not(.pending)').length).toBe(1);
    r.unmount();

    // Reload: a fresh App instance still shows the warning once with 1 turn.
    const r2 = await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 'tok' })} />);
    await until(
      () => shownSession(r2.container) === 'recv' && (r2.container.querySelector('#convo')?.textContent ?? '').includes(CAP_REASON),
      'delivery.refused warning after reload'
    );
    expect(r2.container.querySelectorAll('#convo .delivery-refusal').length).toBe(1);
    expect(r2.container.querySelectorAll('#convo .tb:not(.pending)').length).toBe(1);
    r2.unmount();
  });

  it('shows a live delivery.refused event from the stream and deduplicates by event id', async () => {
    const fx = makeFixture({ initialRefusals: [] });
    const r = await render(<App dataSource={new LiveDataSource({ baseUrl: BASE, token: 'tok' })} />);

    await until(() => shownSession(r.container) === 'recv', 'session loaded');
    expect(r.container.querySelectorAll('#convo .delivery-refusal').length).toBe(0);

    const e = refusalEvent();
    fx.push(e);
    await until(
      () => r.container.querySelectorAll('#convo .delivery-refusal').length === 1,
      'live delivery.refused warning rendered'
    );
    expect(r.container.querySelector('#convo .delivery-refusal')?.textContent).toContain(CAP_REASON);

    // Sending the same event id again does not duplicate the warning.
    fx.push(e);
    await flush();
    expect(r.container.querySelectorAll('#convo .delivery-refusal').length).toBe(1);
    expect(r.container.querySelectorAll('#convo .tb:not(.pending)').length).toBe(1);
    r.unmount();
  });

  it('shows recorded delivery.refused events from ReplayDataSource', async () => {
    const jsonl = [
      ev({ seq: 1, session: 'recv', kind: 'session.registered', agent: 'claude', folder: '/w', time: '2026-12-18T10:00:00Z' }),
      ev({ seq: 2, session: 'recv', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'check', time: '2026-12-18T10:00:00Z' }),
      ev({ seq: 3, session: 'recv', kind: 'model.requested', turn: 'T1', exchange: 'x1', time: '2026-12-18T10:00:10Z' }),
      ev({ seq: 4, session: 'recv', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'ok', time: '2026-12-18T10:00:20Z' }),
      ev({ seq: 5, session: 'recv', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished', time: '2026-12-18T10:01:00Z' }),
      refusalEvent(),
    ]
      .map((e) => JSON.stringify(e))
      .join('\n');

    const r = await render(<App dataSource={new ReplayDataSource(jsonl)} />);
    await until(
      () => shownSession(r.container) === 'recv' && r.container.querySelectorAll('#convo .delivery-refusal').length === 1,
      'replay delivery.refused warning'
    );
    expect(r.container.querySelector('#convo .delivery-refusal')?.textContent).toContain(CAP_REASON);
    expect(r.container.querySelectorAll('#convo .tb:not(.pending)').length).toBe(1);
    r.unmount();
  });
});
