// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { LiveDataSource } from '../data/LiveDataSource';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { addDeliveryRefusal, deliveryRefusal, refusalsAfter } from '../data/deliveryRefusals';
import { CockpitEvent, Turn } from '../types';
import { ev, render, unmountAll, until } from './helpers';

const BASE = 'http://cockpit.test';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

describe('deliveryRefusals helpers', () => {
  it('parses session-level delivery.refused events and ignores other kinds', () => {
    const e = ev({
      id: 'ev_ref_1',
      session: 'sess_1',
      kind: 'delivery.refused',
      time: '2026-12-19T10:05:00Z',
      error: 'Delivery stopped: session cost cap ($0.25) reached.',
    });
    expect(deliveryRefusal(e)).toEqual({
      id: 'ev_ref_1',
      sessionId: 'sess_1',
      time: '2026-12-19T10:05:00Z',
      error: 'Delivery stopped: session cost cap ($0.25) reached.',
    });
    expect(deliveryRefusal(ev({ id: 'ev_2', session: 'sess_1', kind: 'turn.started' }))).toBeNull();
  });

  it('deduplicates by event id and sorts oldest-first', () => {
    const r2 = { id: 'ev_2', sessionId: 's', time: '2026-12-19T10:05:00Z', error: 'second' };
    const r1 = { id: 'ev_1', sessionId: 's', time: '2026-12-19T10:02:00Z', error: 'first' };
    const list1 = addDeliveryRefusal(undefined, r2);
    const list2 = addDeliveryRefusal(list1, r1);
    expect(list2.map((r) => r.id)).toEqual(['ev_1', 'ev_2']);
    expect(addDeliveryRefusal(list2, { ...r1, error: 'duplicate' })).toBe(list2);
  });

  it('places each refusal after the last turn started at or before it', () => {
    const turns = [
      { id: 'T1', turnNumber: 1, sessionId: 's', startedAt: '2026-12-19T10:00:00Z' } as Turn,
      { id: 'T2', turnNumber: 2, sessionId: 's', startedAt: '2026-12-19T10:10:00Z' } as Turn,
    ];
    const placed = refusalsAfter(turns, [
      { id: 'before', sessionId: 's', time: '2026-12-19T09:59:00Z', error: 'early' },
      { id: 'mid', sessionId: 's', time: '2026-12-19T10:05:00Z', error: 'cap' },
      { id: 'after', sessionId: 's', time: '2026-12-19T10:12:00Z', error: 'late' },
    ]);
    expect(placed.get(-1)?.map((r) => r.id)).toEqual(['before']);
    expect(placed.get(0)?.map((r) => r.id)).toEqual(['mid']);
    expect(placed.get(1)?.map((r) => r.id)).toEqual(['after']);
  });
});

describe('ReplayDataSource delivery refusals', () => {
  it('reads session-level delivery.refused events from a jsonl record', async () => {
    const lines = [
      ev({ id: 'e1', seq: 1, session: 's1', kind: 'turn.started', turn: 'T1', time: '2026-12-19T10:00:00Z', text: 'hi' }),
      ev({ id: 'e2', seq: 2, session: 's1', kind: 'turn.completed', turn: 'T1', time: '2026-12-19T10:01:00Z', outcome: 'finished' }),
      ev({ id: 'e3', seq: 3, session: 's1', kind: 'delivery.refused', time: '2026-12-19T10:02:00Z', error: 'Cost cap ($0.25) reached' }),
    ].map((e) => JSON.stringify(e)).join('\n');

    const src = new ReplayDataSource(lines);
    const refusals = await src.getDeliveryRefusals('s1');
    expect(refusals).toHaveLength(1);
    expect(refusals[0].error).toContain('$0.25');
  });
});

describe('Cost-cap delivery refusals in the conversation (Issue #20)', () => {
  function setupLiveFixture(opts: { initialRefusals?: CockpitEvent[] } = {}) {
    const enc = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const summary = {
      id: 'sess_recv',
      agent: 'claude',
      folder: '/w',
      started: '2026-12-19T10:00:00Z',
      last: '2026-12-19T10:01:00Z',
      open: true,
      turns: 1,
      usage: { input_tokens: 10, output_tokens: 5 },
    };
    const turnRow = {
      id: 'T1',
      session: 'sess_recv',
      agent: 'claude',
      folder: '/w',
      prompt: 'Check the PR',
      reply: 'Done.',
      started_seq: 1,
      started: '2026-12-19T10:00:00Z',
      ended: '2026-12-19T10:01:00Z',
      state: 'completed',
      usage: { input_tokens: 10, output_tokens: 5 },
      cost_usd: 0.25,
      cost_complete: true,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/v0/events')) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller;
            init?.signal?.addEventListener('abort', () => {
              try { controller.error(new DOMException('aborted', 'AbortError')); } catch {}
            });
          },
        });
        return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
      if (url.includes('/api/v0/sessions/sess_recv/events') && url.includes('kind=delivery.refused')) {
        return json({ store: 'st_1', events: opts.initialRefusals ?? [], next_after: null });
      }
      if (url.includes('/api/v0/turns?')) {
        return json({ store: 'st_1', seq: 2, turns: [turnRow], next_before: null });
      }
      if (url.includes('/api/v0/sessions')) {
        return json({ store: 'st_1', seq: 2, sessions: [summary] });
      }
      if (url.includes('/api/v0/turns/T1')) {
        return json(turnRow);
      }
      if (url.includes('/api/v0/settings')) {
        return json({ settings: {}, version: 1 });
      }
      if (url.includes('/api/v0/agents')) {
        return json({ agents: [] });
      }
      if (url.includes('/api/v0/approvals')) {
        return json({ approvals: [] });
      }
      if (url.includes('/api/v0/runners')) {
        return json({ runners: [] });
      }
      if (url.includes('/api/v0/version')) {
        return json({ version: '0.6.16' });
      }
      return json({});
    });

    vi.stubGlobal('fetch', fetchMock);
    const dataSource = new LiveDataSource({ baseUrl: BASE, token: 'tok_test' });

    const pushStreamEvent = (event: CockpitEvent) => {
      if (!streamController) throw new Error('stream not open');
      streamController.enqueue(
        enc.encode(`id: st_1/${event.seq ?? 99}\nevent: ${event.kind}\ndata: ${JSON.stringify(event)}\n\n`),
      );
    };

    return { dataSource, pushStreamEvent };
  }

  it('shows recorded delivery.refused warning on open with no extra numbered turn', async () => {
    const refusal = ev({
      id: 'ev_cap_1',
      seq: 3,
      session: 'sess_recv',
      kind: 'delivery.refused',
      time: '2026-12-19T10:02:00Z',
      error: 'Reply blocked: session cost cap of $0.25 exceeded',
    });
    const { dataSource } = setupLiveFixture({ initialRefusals: [refusal] });

    const { container } = await render(<App dataSource={dataSource} />);

    await until(() => container.querySelector('[data-delivery-refusal="ev_cap_1"]') !== null, 'recorded refusal');

    const el = container.querySelector('[data-delivery-refusal="ev_cap_1"]');
    expect(el?.textContent).toContain('$0.25');
    expect(container.querySelectorAll('[data-delivery-refusal]')).toHaveLength(1);
    expect(container.querySelectorAll('.tb.pick')).toHaveLength(1);
  });

  it('shows streamed delivery.refused live and deduplicates by event id', async () => {
    const { dataSource, pushStreamEvent } = setupLiveFixture({ initialRefusals: [] });
    const { container } = await render(<App dataSource={dataSource} />);

    await until(() => container.querySelectorAll('.tb.pick').length === 1, 'initial turn');
    expect(container.querySelectorAll('[data-delivery-refusal]')).toHaveLength(0);

    const streamed = ev({
      id: 'ev_cap_live',
      seq: 4,
      session: 'sess_recv',
      kind: 'delivery.refused',
      time: '2026-12-19T10:03:00Z',
      error: 'Reply blocked: session cost cap of $0.25 exceeded',
    });

    await act(async () => {
      pushStreamEvent(streamed);
      pushStreamEvent(streamed);
    });

    await until(() => container.querySelector('[data-delivery-refusal="ev_cap_live"]') !== null, 'streamed refusal');

    const nodes = container.querySelectorAll('[data-delivery-refusal="ev_cap_live"]');
    expect(nodes).toHaveLength(1);
    expect(nodes[0].textContent).toContain('$0.25');
    expect(container.querySelectorAll('.tb.pick')).toHaveLength(1);
  });
});
