// @vitest-environment jsdom
// No typed message is lost when a key stops working under it (data/unsent.ts):
// text in a box, a message whose own send was refused or not answered, and a
// new session's first message. The connect screen shows each with what it was
// for, and signing in again in the same tab puts it back in its box. A send is
// done only when the service accepted it.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Cockpit } from '../Cockpit';
import { click, flushTurns, render, unmountAll, useKeyItself } from './helpers';

const OLD = 'tok-old';
const FRESH = 'tok-fresh';
const ELSEWHERE = 'http://127.0.0.1:9999';
const KEPT = 'agentbus.unsent';
const NO_POLICY = 'The key mine may not startTurn: key_00000000000000dd holds no policy that can be read.';
const REFUSED = { error: NO_POLICY, rule: 'key_00000000000000dd holds no policy that can be read' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const row = (id: string, title: string) => ({ id, title, agent: 'a1', folder: '/w', started: '2026-12-23T09:00:00Z', last: '2026-12-23T09:00:00Z', open: true, turns: 0, usage: { input_tokens: 0, output_tokens: 0 } });

function service() {
  const s = {
    ended: false,
    // A second token that stopped working.
    alsoEnded: '',
    // Answers POST /turns in place of the usual 202.
    send: undefined as undefined | (() => Response | Promise<Response>),
    posts: [] as { path: string; body: Record<string, unknown> }[],
    streams: [] as ReadableStreamDefaultController<Uint8Array>[],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input).pathname;
      const method = init?.method ?? 'GET';
      const token = (new Headers(init?.headers).get('Authorization') ?? '').replace('Bearer ', '');
      if (method === 'POST') s.posts.push({ path, body: JSON.parse(String(init?.body ?? '{}')) });
      if (method === 'POST' && path === '/api/v0/turns' && s.send) return s.send();
      if ((s.ended && token === OLD) || (s.alsoEnded && token === s.alsoEnded)) return json(REFUSED, 403);
      if (method === 'POST' && path === '/api/v0/turns') return json({ session: s.posts.at(-1)!.body.session, turn: 'T1', state: 'submitted' }, 202);
      if (method === 'POST' && path === '/api/v0/workspaces') {
        const { folder } = s.posts.at(-1)!.body;
        return json({ workspace: `ws_${folder}`, folder, mode: 'copy' }, 201);
      }
      if (method === 'POST' && path === '/api/v0/sessions') return json({ session: 'new1', workspace: s.posts.at(-1)!.body.workspace }, 201);
      if (path === '/api/v0/sessions') return json({ store: 'st', seq: 1, sessions: [row('one', 'Fix the parser'), row('two', 'Write the docs'), ...(s.posts.some((p) => p.path === '/api/v0/sessions') ? [row('new1', 'The new one')] : [])] });
      if (path === '/api/v0/turns') return json({ store: 'st', seq: 1, turns: [], next_before: null });
      if (path === '/api/v0/agents') return json({ agents: [{ id: 'a1', name: 'Builder', harness: 'claude', access: 'subscription' }] });
      if (path === '/api/v0/harnesses') return json({ harnesses: [{ name: 'claude', label: 'Claude Code', found: true, signed_in: true, access: [{ kind: 'subscription', label: 'Subscription', models: ['opus'] }] }] });
      if (path === '/api/v0/events')
        return new Response(new ReadableStream<Uint8Array>({ start: (c) => void s.streams.push(c) }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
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
async function signIn(c: HTMLElement, token: string, address?: string) {
  if (address) await type(c.querySelector('input[name="address"]'), address);
  await type(c.querySelector('input[name="token"]'), token);
  await submit(c.querySelector('form.connect'));
  await useKeyItself(c);
  await flushTurns();
}
const box = (c: HTMLElement) => c.querySelector('#convo textarea') as HTMLTextAreaElement;
const sendBox = (c: HTMLElement) => submit(c.querySelector('#c-reply form'));
const cards = (c: HTMLElement, where = '.unsent') => [...c.querySelectorAll(`${where} .row`)].map((x) => [x.querySelector('.row-name')!.textContent, x.querySelector('.ctx-text')!.textContent]);
// The key ends: the stream breaks and its next request is refused.
async function endKey(s: ReturnType<typeof service>, c: HTMLElement) {
  s.ended = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    for (const x of s.streams.splice(0)) x.close();
    await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
  } finally {
    vi.useRealTimers();
  }
  await flushTurns();
  expect(c.querySelector('form.connect')).not.toBeNull();
}
const offers = (c: HTMLElement) => cards(c, '.unsent-offer');
const words = (c: HTMLElement) => [...c.querySelectorAll('.unsent [data-state]')].map((x) => x.getAttribute('aria-label'));
const turnsSent = (s: ReturnType<typeof service>) => s.posts.filter((p) => p.path === '/api/v0/turns').map((p) => p.body);
async function newSession(c: HTMLElement, folder = '/w') {
  await click(c.querySelector('#sessions button.new-session'));
  await flushTurns();
  const dialog = c.querySelector('.new-dialog')!;
  await type(dialog.querySelector('input[name="folder"]'), folder);
  await submit(dialog);
}
async function opened(token = OLD) {
  const s = service();
  const { container: c } = await render(<Cockpit />);
  await signIn(c, token);
  return { s, c };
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

describe('text that was not sent when the key ended', () => {
  it('in two boxes: each is shown with its session and Copy, stored only from then, and back in its box', async () => {
    const { s, c } = await opened();
    const copied = vi.fn();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: copied } }));
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    await type(box(c), 'first text\nline two');
    await click(c.querySelector('[data-session="two"]'));
    await flushTurns();
    await type(box(c), 'second text');
    expect(sessionStorage.getItem(KEPT)).toBeNull();
    await endKey(s, c);
    expect(cards(c)).toEqual([
      ['For Fix the parser', 'first text\nline two'],
      ['For Write the docs', 'second text'],
    ]);
    await click(c.querySelector('.unsent .copy'));
    expect(copied).toHaveBeenCalledWith('first text\nline two');
    // Copy sends no form: the person is still on the connect screen.
    expect(c.querySelector('form.connect')).not.toBeNull();
    expect(sessionStorage.getItem(KEPT)).toContain('second text');

    await signIn(c, FRESH);
    expect(sessionStorage.getItem(KEPT)).toBeNull();
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    expect(box(c).value).toBe('first text\nline two');
    await click(c.querySelector('[data-session="two"]'));
    await flushTurns();
    expect(box(c).value).toBe('second text');
    expect(s.posts).toEqual([]);
  });

  it('a message whose own send is refused is kept, with what was typed after it', async () => {
    const { s, c } = await opened();
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    let answer!: (r: Response) => void;
    s.send = () => new Promise((r) => (answer = r));
    await type(box(c), 'the sent one');
    await sendBox(c);
    expect(box(c).value).toBe('');
    await type(box(c), 'the next one');
    await act(async () => answer(json(REFUSED, 403)));
    await flushTurns();
    expect(cards(c)).toEqual([
      ['For Fix the parser', 'the sent one'],
      ['For Fix the parser', 'the next one'],
    ]);
    // The service refused it, so it was not sent.
    expect(words(c)).toEqual(['Not sent', 'Not sent']);
    s.send = undefined;
    await signIn(c, FRESH);
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    // One box takes one text. The other stays on offer, and is never joined.
    expect(box(c).value).toBe('the sent one');
    expect(offers(c)).toEqual([['For Fix the parser', 'the next one']]);
    await click(c.querySelector('.unsent-back'));
    expect(box(c).value).toBe('the sent one');
    expect(c.querySelector('.unsent-offer')?.textContent).toContain('Send or clear the text in the box first.');
    expect(sessionStorage.getItem(KEPT)).toContain('the next one');
    await sendBox(c);
    await click(c.querySelector('.unsent-back'));
    expect(box(c).value).toBe('the next one');
    expect(c.querySelector('.unsent-offer')).toBeNull();
    expect(sessionStorage.getItem(KEPT)).toBeNull();
    await sendBox(c);
    expect(turnsSent(s).map((b) => b.prompt)).toEqual(['the sent one', 'the sent one', 'the next one']);
  });

  it('two new sessions: each text goes back only to its own, with its own folder', async () => {
    const { s, c } = await opened();
    await newSession(c, '/a');
    s.send = () => new Promise(() => undefined);
    await type(box(c), 'for a');
    await sendBox(c);
    await newSession(c, '/b');
    await type(box(c), 'for b');
    await endKey(s, c);
    expect(cards(c)).toEqual([
      ['For a new session', 'for a'],
      ['For a new session', 'for b'],
    ]);
    s.send = undefined;
    await signIn(c, FRESH);
    expect(box(c).value).toBe('for b');
    expect(offers(c)).toEqual([['For a new session', 'for a']]);
    const from = s.posts.length;
    await sendBox(c);
    await click(c.querySelector('.unsent-back'));
    expect(box(c).value).toBe('for a');
    await sendBox(c);
    const made = s.posts.slice(from).filter((p) => p.path === '/api/v0/sessions').map((p) => p.body.workspace);
    expect(made).toEqual(['ws_/b', 'ws_/a']);
    expect(turnsSent(s).slice(-2).map((b) => b.prompt)).toEqual(['for b', 'for a']);
  });

  it('two messages for one new session: the second goes to the session the first one starts', async () => {
    const { s, c } = await opened();
    await newSession(c);
    s.send = () => new Promise(() => undefined);
    await type(box(c), 'first');
    await sendBox(c);
    await type(box(c), 'second');
    await endKey(s, c);
    s.send = undefined;
    await signIn(c, FRESH);
    expect(box(c).value).toBe('first');
    expect(offers(c)).toEqual([['For a new session', 'second']]);
    await sendBox(c);
    await click(c.querySelector('.unsent-back'));
    await flushTurns();
    expect(box(c).value).toBe('second');
    expect(sessionStorage.getItem(KEPT)).toBeNull();
    await sendBox(c);
    expect(turnsSent(s).at(-1)).toMatchObject({ session: 'new1', prompt: 'second' });
    // The first went twice, as one request; the second opened no session.
    expect(s.posts.filter((p) => p.path === '/api/v0/sessions')).toHaveLength(2);
  });

  // The key ended while the message was on its way, so it may have run.
  async function unanswered(first: boolean) {
    const { s, c } = await opened();
    if (first) await newSession(c);
    else {
      await click(c.querySelector('[data-session="one"]'));
      await flushTurns();
    }
    s.send = () => new Promise(() => undefined);
    await type(box(c), 'run it');
    await sendBox(c);
    await endKey(s, c);
    expect(words(c)).toEqual(['May not have been sent']);
    s.send = undefined;
    return { s, c };
  }
  const reopen = async (c: HTMLElement, first: boolean) => {
    await signIn(c, FRESH);
    if (first) return;
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
  };

  it.each([
    ['in a session', false],
    ['the first of a new session', true],
  ])('a message that may have run, %s, goes again as the same request, under its own key', async (_name, first) => {
    const { s, c } = await unanswered(first);
    await reopen(c, first);
    expect(box(c).value).toBe('run it');
    await sendBox(c);
    const [was, now, ...more] = turnsSent(s);
    expect(more).toEqual([]);
    expect(was.idempotency_key).toBeTruthy();
    expect(now).toEqual(was);
    const made = s.posts.filter((p) => p.path === '/api/v0/sessions').map((p) => p.body);
    expect(made).toHaveLength(first ? 2 : 0);
    if (first) expect(made[1]).toEqual(made[0]);
    // The key is spent: the same words later are a new message.
    await type(box(c), 'run it');
    await sendBox(c);
    expect(turnsSent(s)[2].idempotency_key).not.toBe(was.idempotency_key);
  });

  it('edited, or cleared and typed anew, it is a new message with a new key', async () => {
    for (const edit of [['run it twice'], ['', 'run it']]) {
      sessionStorage.clear();
      const { s, c } = await unanswered(false);
      await reopen(c, false);
      for (const text of edit) await type(box(c), text);
      await sendBox(c);
      const [was, now] = turnsSent(s);
      expect(now.prompt).toBe(edit.at(-1));
      expect(now.idempotency_key).not.toBe(was.idempotency_key);
      unmountAll();
    }
  });

  it('keeps its key and its words over a second ended sign-in and a page load', async () => {
    const { s, c } = await unanswered(false);
    await reopen(c, false);
    s.alsoEnded = FRESH;
    await endKey(s, c);
    expect(words(c)).toEqual(['May not have been sent']);
    unmountAll();
    const { container } = await render(<Cockpit />);
    expect(words(container)).toEqual(['May not have been sent']);
    s.alsoEnded = '';
    await reopen(container, false);
    await sendBox(container);
    const [was, now] = turnsSent(s);
    expect(now).toEqual(was);
  });

  it('while signed in too: Edit on a send with no answer keeps its key, and on a refused one does not', async () => {
    for (const [answer, same] of [
      [() => Promise.reject(new TypeError('Failed to fetch')), true],
      [() => json({ error: 'busy' }, 500), true],
      [() => json({ error: 'no such agent' }, 400), false],
    ] as const) {
      const { s, c } = await opened();
      await click(c.querySelector('[data-session="one"]'));
      await flushTurns();
      s.send = answer;
      await type(box(c), 'run it');
      await sendBox(c);
      await click(c.querySelector('.pend-back'));
      s.send = undefined;
      await sendBox(c);
      const [was, now] = turnsSent(s);
      expect(now.idempotency_key === was.idempotency_key).toBe(same);
      unmountAll();
      sessionStorage.clear();
    }
  });

  it('a send is done when the service accepts it: not kept then, and let go if the answer comes late', async () => {
    const { s, c } = await opened();
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    await type(box(c), 'accepted');
    await sendBox(c);
    let answer!: (r: Response) => void;
    s.send = () => new Promise((r) => (answer = r));
    await type(box(c), 'still on its way');
    await sendBox(c);
    await endKey(s, c);
    expect(cards(c)).toEqual([['For Fix the parser', 'still on its way']]);
    await act(async () => answer(json({ session: 'one', turn: 'T2', state: 'submitted' }, 202)));
    await flushTurns();
    expect(cards(c)).toEqual([]);
    expect(sessionStorage.getItem(KEPT)).toBeNull();
  });

  it.each([
    ['typed', false],
    ['sent and refused', true],
  ])('the first message of a new session, %s, opens that session again with its text', async (_name, sent) => {
    const { s, c } = await opened();
    await newSession(c);
    await type(box(c), 'a first prompt');
    if (sent) {
      s.ended = true;
      await sendBox(c);
    } else await endKey(s, c);
    expect(cards(c)).toEqual([['For a new session', 'a first prompt']]);
    await signIn(c, FRESH);
    expect(box(c).value).toBe('a first prompt');
    const before = s.posts.length;
    await sendBox(c);
    const after = s.posts.slice(before);
    expect(after.map((p) => p.path)).toEqual(['/api/v0/sessions', '/api/v0/turns']);
    expect(after[0].body.workspace).toBe('ws_/w');
    expect(after[1].body).toMatchObject({ session: 'new1', agent: 'a1', prompt: 'a first prompt' });
  });

  it('is still there after the page loads again, as a sign-in link opened in this tab does', async () => {
    const { s, c } = await opened();
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    await type(box(c), 'kept over a load');
    await endKey(s, c);
    unmountAll();
    const { container: again } = await render(<Cockpit />);
    expect(cards(again)).toEqual([['For Fix the parser', 'kept over a load']]);
    await signIn(again, FRESH);
    await click(again.querySelector('[data-session="one"]'));
    await flushTurns();
    expect(box(again).value).toBe('kept over a load');
    expect(sessionStorage.getItem(KEPT)).toBeNull();
  });

  it('goes with Dismiss, from the screen and the storage', async () => {
    const { s, c } = await opened();
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    await type(box(c), 'a secret');
    await endKey(s, c);
    await click(c.querySelector('.unsent-dismiss'));
    expect(c.querySelector('.unsent')).toBeNull();
    expect(sessionStorage.getItem(KEPT)).toBeNull();
    await signIn(c, FRESH);
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    expect(box(c).value).toBe('');
  });

  it('waits for its own service when the person signs in to another', async () => {
    const { s, c } = await opened();
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    await type(box(c), 'for the first service');
    await endKey(s, c);
    await signIn(c, FRESH, ELSEWHERE);
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    expect(box(c).value).toBe('');
    await click(c.querySelector('button.disconnect'));
    await flushTurns();
    expect(cards(c)).toEqual([['For Fix the parser', 'for the first service']]);
    expect(c.querySelector('.unsent .row-line')?.textContent).toBe('http://127.0.0.1:8787');
  });

  it('is not kept by Sign out, which the person chose', async () => {
    const { c } = await opened();
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    await type(box(c), 'given up');
    await click(c.querySelector('button.disconnect'));
    await flushTurns();
    expect(c.querySelector('form.connect')).not.toBeNull();
    expect(c.querySelector('.unsent')).toBeNull();
    expect(sessionStorage.getItem(KEPT)).toBeNull();
    await signIn(c, FRESH);
    await click(c.querySelector('[data-session="one"]'));
    await flushTurns();
    expect(box(c).value).toBe('');
  });
});
