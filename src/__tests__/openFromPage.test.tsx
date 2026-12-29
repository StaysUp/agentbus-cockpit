// @vitest-environment jsdom
// Opening a session from another page (Automations, API keys, Map): any open
// new-session draft gives way to that session, and on a narrow screen the
// cockpit moves straight to its conversation.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { NARROW_QUERY } from '../columns';
import { LiveDataSource } from '../data/LiveDataSource';
import { click, flushTurns, render, unmountAll, untilPopstate } from './helpers';

const BASE = 'http://cockpit.test';
const AT = '2026-12-27T06:00:00Z';
const KEY = 'key_00000000000000aa';
const RUN = 'ar_0000000000000001';
const SETUP = { draft: 'd1', req: { agent: 'a_scout', folder: '/w/app' } };
const KINDS = ['turn.asked', 'on.registered', 'on.removed', 'runner.enrolled', 'runner.gone', 'runner.reported', 'runner.removed'];
const OPENAPI = {
  paths: {
    '/api/v0/automations': { get: {}, post: {} },
    '/api/v0/automations/{id}': { get: {}, delete: {} },
    '/api/v0/automations/runs/{id}': { get: {} },
    '/api/v0/keys': { get: {}, post: {} },
    '/api/v0/keys/me': { get: {} },
    '/api/v0/keys/{id}': { get: {}, patch: {}, delete: {} },
    '/api/v0/keys/{id}/made': { get: {} },
    '/api/v0/costs': { get: {} },
  },
  components: { schemas: { EventFields: { properties: { kind: { anyOf: [{ enum: KINDS }] } } } } },
};

const ORIGIN = { kind: 'automation', automation: 'gap_scan', run: RUN, step: 'scan', title: 'Daily gap scan' };
const SESSIONS = [
  { id: 's_caller', title: 'Planning', started: AT, last: AT, turns: 1, state: 'completed', agent: 'a_scout', client: '' },
  { id: 's_scan', title: 'Gap scan run', started: AT, last: AT, turns: 1, state: 'working', agent: 'a_scout', client: '', origin: ORIGIN },
];
const TURNS = [
  { id: 't_caller', session: 's_caller', number: 1, started_seq: 1, started: AT, ended: AT, asked: AT, state: 'completed', agent: 'a_scout', folder: '/w/app' },
  { id: 't_scan', session: 's_scan', number: 1, started_seq: 2, started: AT, asked: AT, state: 'working', agent: 'a_scout', folder: '/w/app', origin: ORIGIN },
];
const AUTOMATION = {
  package: 'gap_scan',
  kind: 'automation',
  version: 1,
  title: 'Daily gap scan',
  description: 'Checks the record.',
  on: { call: {} },
  steps: [{ id: 'scan', uses: 'ask_agent', with: { agent: 'Scout', prompt: 'Scan.' } }],
};
const RUN_ROW = { id: RUN, automation: 'gap_scan', version: 1, state: 'completed', trigger: 'call', started: AT, ended: AT };

function serve() {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, BASE);
    const path = url.pathname.replace('/api/v0', '');
    if (path === '/openapi.json') return json(OPENAPI);
    if (path === '/version') return json({ version: 'dev' });
    if (path === '/settings') return json({ created: AT });
    if (path === '/events') return new Response(new ReadableStream({ start() {} }), { status: 200 });
    if (path === '/sessions') return json({ store: 'st', seq: 2, sessions: SESSIONS });
    if (path === '/turns') {
      const sid = url.searchParams.get('session');
      return json({ store: 'st', seq: 2, turns: sid ? TURNS.filter((t) => t.session === sid) : TURNS, next_before: null });
    }
    const turn = /^\/turns\/([^/]+)$/.exec(path);
    if (turn) {
      const found = TURNS.find((t) => t.id === turn[1]);
      return found ? json({ turn: { ...found, prompt: 'Prompt.', reply: 'Reply.' } }) : json({ error: 'not found' }, 404);
    }
    if (/^\/sessions\/[^/]+\/events$/.test(path)) return json({ store: 'st', seq: 2, events: [] });
    if (path === '/agents') return json({ agents: [{ id: 'a_scout', name: 'Scout', harness: 'claude', access: 'subscription', mode: 'direct', ready: true }] });
    if (path === '/ons') return json({ ons: [] });
    if (path === '/costs') return json({ by: url.searchParams.get('by'), costs: [], next_before: null });
    if (path === '/keys/me') return json({ id: KEY, name: 'first key', created: AT, policy: {}, version: 1, inherits: [] });
    if (path === '/keys') return json({ keys: [{ id: KEY, name: 'first key', created: AT, policy: {}, version: 1, inherits: [] }] });
    if (path === `/keys/${KEY}/signins`) return json({ signins: [] });
    if (path === `/keys/${KEY}/made`) {
      return json({
        ends: { keys: [], agents: [], ons: [], signins: 0 },
        goes_on: { turns: [{ id: 't_scan', session: 's_scan', state: 'working', asked: AT }], ons: [] },
      });
    }
    if (path === '/automations') return json({ automations: [{ name: 'gap_scan', version: 1, title: AUTOMATION.title, summary: AUTOMATION.description, on: AUTOMATION.on, added: AT, last_run: RUN_ROW }] });
    if (path === '/automations/gap_scan') return json({ id: 'am_1', digest: 'd', added: AT, package: AUTOMATION, key: KEY });
    if (path === '/automations/runs') return json({ runs: [RUN_ROW], next_before: null });
    if (path === `/automations/runs/${RUN}`) {
      return json({
        ...RUN_ROW,
        session: 's_caller',
        key: KEY,
        steps: [{ id: 'scan', uses: 'ask_agent', state: 'completed', session: 's_scan', turn: 't_scan', result: 'Done.' }],
      });
    }
    return json({ error: 'not found' }, 404);
  });
}

// Cancelable click, so client-side navigation links do not fall through to jsdom.
async function press(el: Element | null | undefined) {
  if (!el) throw new Error('nothing to click');
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  });
  await flushTurns();
}

async function openApp(path: string, withDraft = false) {
  serve();
  window.history.replaceState(null, '', path);
  const r = await render(
    <App
      dataSource={new LiveDataSource({ baseUrl: BASE, token: 't' })}
      restored={withDraft ? [{ id: 'u1', title: 'a new session', text: 'hello', setup: SETUP }] : undefined}
    />
  );
  await flushTurns();
  return r.container;
}

const narrow = () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === NARROW_QUERY, addEventListener() {}, removeEventListener() {} }));
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('opening a session from another page', () => {
  it('Automations: drops an open draft for both another session and the one open before the draft', async () => {
    const c = await openApp('/', true);
    expect(c.querySelector('#convo .colhead-title')!.textContent).toBe('New session');

    await press(c.querySelector('.side-links a[href="/agents"]'));
    await press(c.querySelector('a[href="/automations"]'));
    await press(c.querySelector('[data-automation="gap_scan"] .row-name'));
    await press(c.querySelector(`[data-run="${RUN}"] .row-name`));
    await press(c.querySelector('[data-session-link="s_scan"]'));

    expect(window.location.pathname).toBe('/');
    expect((c.querySelector('#convo') as HTMLElement).dataset.session).toBe('s_scan');
    expect(c.querySelector('#convo .colhead-title')!.textContent).toBe('Gap scan run');

    // Same when reopening the session that was selected before the draft opened.
    unmountAll();
    const again = await openApp('/', true);
    expect(again.querySelector('#convo .colhead-title')!.textContent).toBe('New session');
    await press(again.querySelector('.side-links a[href="/agents"]'));
    await press(again.querySelector('a[href="/automations"]'));
    await press(again.querySelector('[data-automation="gap_scan"] .row-name'));
    await press(again.querySelector(`[data-run="${RUN}"] .row-name`));
    await press(again.querySelector('[data-session-link="s_caller"]'));

    expect(window.location.pathname).toBe('/');
    expect((again.querySelector('#convo') as HTMLElement).dataset.session).toBe('s_caller');
    expect(again.querySelector('#convo .colhead-title')!.textContent).toBe('Planning');
  });

  it('API keys: opening a running turn drops an open draft and shows that turn’s session', async () => {
    const c = await openApp('/', true);
    expect(c.querySelector('#convo .colhead-title')!.textContent).toBe('New session');

    await press(c.querySelector('.side-links a[href="/keys"]'));
    await click(c.querySelector(`[data-key="${KEY}"] .act-remove`));
    await flushTurns();
    await click(c.querySelector('.key-open-turn'));
    await flushTurns();

    expect(window.location.pathname).toBe('/');
    expect((c.querySelector('#convo') as HTMLElement).dataset.session).toBe('s_scan');
    expect(c.querySelector('#convo .colhead-title')!.textContent).toBe('Gap scan run');
  });

  it('API keys on a narrow screen: opening a running turn opens its conversation column, and Back goes to Sessions', async () => {
    narrow();
    const c = await openApp('/keys');

    await click(c.querySelector(`[data-key="${KEY}"] .act-remove`));
    await flushTurns();
    await click(c.querySelector('.key-open-turn'));
    await flushTurns();

    expect(window.location.pathname).toBe('/');
    expect(c.querySelector('#app')!.getAttribute('data-column')).toBe('convo');
    expect((c.querySelector('#convo') as HTMLElement).dataset.session).toBe('s_scan');

    await untilPopstate(() => click(c.querySelector('#c-head .col-back')), 'Back to Sessions');
    expect(c.querySelector('#app')!.getAttribute('data-column')).toBe('sessions');
  });

  it('Map: continues to drop an open draft and open the chosen session', async () => {
    const c = await openApp('/', true);
    expect(c.querySelector('#convo .colhead-title')!.textContent).toBe('New session');

    await click(c.querySelector('#sessions button[aria-label="Map"]'));
    await flushTurns();
    const node = [...c.querySelectorAll('.map-title')].find((el) => el.textContent?.includes('Step scan'));
    await click(node);
    await flushTurns();

    expect(window.location.pathname).toBe('/');
    expect((c.querySelector('#convo') as HTMLElement).dataset.session).toBe('s_scan');
  });
});
