// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { LiveDataSource } from '../data/LiveDataSource';
import { click, flushTurns, render, unmountAll } from './helpers';

const WHY = 'folder "/w/typo" does not exist on laptop';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const row = (id: string, title: string) => ({ id, title, agent: 'a1', folder: '/w', started: '2026-12-23T09:00:00Z', last: '2026-12-23T09:00:00Z', open: false, turns: 0, usage: { input_tokens: 0, output_tokens: 0 } });

function service() {
  const s = { answers: [] as ((r: Response) => void)[], posts: [] as { path: string; body: Record<string, unknown> }[] };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input).pathname;
      if (init?.method === 'POST') {
        s.posts.push({ path, body: JSON.parse(String(init.body)) });
        if (path === '/api/v0/sessions') return new Promise<Response>((r) => s.answers.push(r));
        if (path === '/api/v0/turns') return json({ session: 'new1', turn: 'T1', state: 'submitted' }, 202);
      }
      if (path === '/api/v0/openapi.json') return json({ components: { schemas: { SessionRequest: { properties: { folder: {}, agent: {} } } } } });
      if (path === '/api/v0/sessions') return json({ store: 'st', seq: 1, sessions: [row('one', 'Fix the parser'), row('two', 'Write the docs')] });
      if (path === '/api/v0/turns') return json({ store: 'st', seq: 1, turns: [], next_before: null });
      if (path === '/api/v0/agents') return json({ agents: [{ id: 'a1', name: 'Builder', harness: 'claude', access: 'subscription', mode: 'direct' }] });
      if (path === '/api/v0/harnesses') return json({ harnesses: [{ name: 'claude', label: 'Claude Code', found: true, signed_in: true, access: [{ kind: 'subscription', label: 'Subscription', models: ['opus'] }] }] });
      if (path === '/api/v0/events') return new Response(new ReadableStream<Uint8Array>(), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      return json({ error: 'not found' }, 404);
    })
  );
  return s;
}

async function type(el: Element | null, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit(form: Element | null) {
  await act(async () => void form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await flushTurns();
}
const box = (c: HTMLElement) => c.querySelector('#convo textarea') as HTMLTextAreaElement;
const offers = (c: HTMLElement) => [...c.querySelectorAll('.unsent-offer .row')].map((x) => [x.querySelector('.row-name')!.textContent, x.querySelector('.ctx-text')!.textContent]);
async function openOne(c: HTMLElement, id: string) {
  await click(c.querySelector(`[data-session="${id}"]`));
  await flushTurns();
}
async function sentFirst() {
  const s = service();
  const { container: c } = await render(<App dataSource={new LiveDataSource({ baseUrl: 'http://127.0.0.1:8787', token: 't' })} />);
  await flushTurns();
  await click(c.querySelector('#sessions button.new-session'));
  await flushTurns();
  await type(document.querySelector('.new-dialog input[name="folder"]'), '/w/typo');
  await submit(document.querySelector('.new-dialog'));
  await type(box(c), 'a long first message');
  await submit(c.querySelector('#c-reply form'));
  expect(s.answers).toHaveLength(1);
  const refuse = async () => {
    await act(async () => s.answers[0](json({ error: WHY }, 400)));
    await flushTurns();
  };
  return { s, c, refuse };
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a new session left while its first message is being sent', () => {
  it('offers the message again when it is refused, and Put back opens its new session', async () => {
    const { s, c, refuse } = await sentFirst();
    await openOne(c, 'two');
    expect(offers(c)).toEqual([]);
    await refuse();
    expect(c.textContent).toContain('a long first message');
    expect(offers(c)).toEqual([['For a new session', 'a long first message']]);
    expect(c.querySelector('.unsent-offer .row-line')!.textContent).toBe(WHY);
    await openOne(c, 'one');
    expect(offers(c)).toEqual([['For a new session', 'a long first message']]);

    await click(c.querySelector('.unsent-back'));
    await flushTurns();
    expect(offers(c)).toEqual([]);
    expect(box(c).value).toBe('a long first message');
    await submit(c.querySelector('#c-reply form'));
    const starts = s.posts.filter((p) => p.path === '/api/v0/sessions').map((p) => p.body);
    expect(starts).toHaveLength(2);
    expect(starts[1]).toMatchObject({ agent: 'a1', folder: '/w/typo' });
    expect(starts[1].idempotency_key).not.toBe(starts[0].idempotency_key);
  });

  it('offers a refused message once its new session is left, and Dismiss ends it', async () => {
    const { c, refuse } = await sentFirst();
    await refuse();
    expect(c.querySelector('.tb.pending.failed')!.textContent).toContain(WHY);
    expect(offers(c)).toEqual([]);
    await openOne(c, 'two');
    expect(c.textContent).toContain('a long first message');
    expect(offers(c)).toEqual([['For a new session', 'a long first message']]);
    await click(c.querySelector('.unsent-dismiss'));
    expect(offers(c)).toEqual([]);
    await openOne(c, 'one');
    expect(offers(c)).toEqual([]);
  });

  it('offers nothing when the message is accepted', async () => {
    const { s, c } = await sentFirst();
    await openOne(c, 'two');
    await act(async () => s.answers[0](json({ session: 'new1' }, 201)));
    await flushTurns();
    expect(offers(c)).toEqual([]);
  });
});
