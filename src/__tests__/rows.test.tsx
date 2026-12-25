// @vitest-environment jsdom
// One way to pick a row, on every kind: a click opens its detail in the right
// pane; a second click, Esc or the close button closes it; a control in the
// row does its own thing. And the panels whose kinds are tabs.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AgentsPage } from '../components/AgentsColumn';
import { AppsPage } from '../components/AppsPage';
import { MachinesPage } from '../components/MachinesPage';
import { ModelsPage } from '../components/ModelsPage';
import { Row, Rows } from '../components/Row';
import { ReplayDataSource } from '../data/ReplayDataSource';
import type { Nav } from '../page';
import { RunnerInfo, SavedAgent, SecretStatus } from '../types';
import { click, flush, render, unmountAll } from './helpers';

const go = () => undefined;
const NAV: Nav = { cockpit: go, agents: go, keys: go, models: go, integrations: go, packages: go, apps: go, machines: go, settings: go };
const AGENTS = [
  { id: 'a_1', name: 'Ann', harness: 'claude', access: 'subscription', mode: 'direct', model: 'opus', description: 'Plans the work.\nAsks the others.' },
  { id: 'a_2', name: 'Bob', harness: 'claude', access: 'api', mode: 'copy' },
] as SavedAgent[];
const SECRETS: SecretStatus[] = [{ name: 'model/anthropic', set: true, set_at: '2026-12-21T09:00:00Z', set_by: { kind: 'person', key_id: 'key_1', key_name: 'first key' }, version: '1' }];
const RUNNERS = [{ id: 'run_a', name: 'mac', role: 'runner', online: true, last_seen: new Date().toISOString(), labels: ['gpu'], harnesses: [], capacity: 4 }] as unknown as RunnerInfo[];
const secretsApi = { list: async () => SECRETS, put: async () => SECRETS[0], remove: async () => undefined };
const appsApi = {
  listApps: async () => [{ name: 'list_turns', description: 'Lists turns.', where: 'control' }],
  getApp: async () => ({ name: 'list_turns', description: 'Lists turns.', where: 'control', inputs: {}, run: { kind: 'api', method: 'GET', path: '/x' } }) as never,
  addApp: async (d: never) => d,
};

const PAGES: [string, () => React.ReactElement, string, string][] = [
  ['an agent', () => <AgentsPage foot={{ nav: NAV }} agents={AGENTS} onEditAgent={go} />, '[data-agent="a_1"]', 'Asks the others.'],
  ['a model key', () => <ModelsPage nav={NAV} api={secretsApi} agents={AGENTS} />, '[data-secret="model/anthropic"]', 'Used byBob'],
  ['an app', () => <AppsPage nav={NAV} api={appsApi} />, '[data-app="list_turns"]', 'Lists turns.'],
  ['a machine', () => <MachinesPage nav={NAV} machines={{ runners: RUNNERS, error: null, setTurnsAtOnce: async () => undefined }} />, '[data-runner="run_a"]', 'Turns at once'],
];

const pane = (c: HTMLElement) => c.querySelector('.pg-side .info-panel');
const esc = (at: EventTarget = document.body) =>
  act(async () => {
    at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });

afterEach(() => {
  unmountAll();
  window.history.replaceState(null, '', '/');
});

describe('picking a row', () => {
  it.each(PAGES)('%s: a click shows its detail; a second one, Esc and the close button close it', async (_kind, page, row, says) => {
    const { container: c } = await render(page());
    await flush();
    const at = () => c.querySelector(row)!;
    // Nothing is picked until the person picks.
    expect(pane(c)).toBeNull();
    // There is no info button: the click replaces it.
    expect(at().querySelector('.act-info')).toBeNull();
    // The keyboard's way in is the row's name, a button.
    expect(at().querySelector('button.row-name')).not.toBeNull();
    await click(at());
    await flush();
    expect(pane(c)!.textContent).toContain(says);
    expect(at().classList.contains('on')).toBe(true);
    await click(at().querySelector('.row-name'));
    expect(pane(c)).toBeNull();
    expect(at().classList.contains('on')).toBe(false);
    await click(at());
    await esc();
    expect(pane(c)).toBeNull();
    await click(at());
    await click(pane(c)!.querySelector('.info-close'));
    expect(pane(c)).toBeNull();
  });

  it('a button, a link or a field in the row does its own thing and picks nothing', async () => {
    const pick = vi.fn();
    const edit = vi.fn();
    const { container: c } = await render(
      <Rows label="Things">
        <Row name="One" onSelect={pick} line={<a href="#x">link</a>} data={[<input aria-label="n" />]} actions={<button onClick={edit}>Edit</button>}>
          <p>opened</p>
        </Row>
      </Rows>
    );
    for (const el of ['a', 'input', '.row-acts button', '.row-more p']) await click(c.querySelector(el));
    expect(edit).toHaveBeenCalledTimes(1);
    expect(pick).not.toHaveBeenCalled();
    await click(c.querySelector('.row-tx'));
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it('Esc in a field only leaves the field, and Esc in a dialog only closes the dialog', async () => {
    const { container: c } = await render(PAGES[1][1]());
    await flush();
    await click(c.querySelector('[data-secret]'));
    await click(c.querySelector('.act-edit'));
    const field = c.querySelector('input[type="password"]') as HTMLInputElement;
    field.focus();
    await esc(field);
    expect(document.activeElement).not.toBe(field);
    expect(pane(c)).not.toBeNull();
    await click(c.querySelector('.act-remove'));
    expect(c.querySelector('.key-remove-ask')!.textContent).toContain('Agents that use it stop at their next model call. To bring it back, set the key again.');
    await esc();
    expect(c.querySelector('.key-remove-ask')).toBeNull();
    expect(pane(c)).not.toBeNull();
    await esc();
    expect(pane(c)).toBeNull();
  });

  it('with no columns, a row keeps its data in the text block, on the one left edge', async () => {
    const { container: c } = await render(
      <Rows label="Things">
        <Row icon="i" name="One" line="two" data={['bar']} />
      </Rows>
    );
    expect([...c.querySelector('.row-tx')!.children].map((x) => x.className)).toEqual(['row-n', 'row-line', 'row-d']);
  });
});

describe('the panels', () => {
  const tabs = (c: HTMLElement) => [...c.querySelectorAll('.pg-tabs .tab')].map((t) => [t.textContent, t.getAttribute('href'), t.getAttribute('aria-current')]);

  it('related kinds are tabs of one panel, each at its own address, and the menu marks the panel', async () => {
    const models = vi.fn();
    const { container: c } = await render(<ModelsPage nav={{ ...NAV, keys: models }} api={secretsApi} />);
    await flush();
    expect(tabs(c)).toEqual([
      ['API keys', '/keys', null],
      ['Models', '/models', 'page'],
      ['Integrations', '/integrations', null],
    ]);
    expect(c.querySelector('h1')!.textContent).toBe('Keys');
    expect(c.querySelector('.side-links [aria-current="page"]')!.textContent).toBe('Keys');
    // "+ New" is the open tab's.
    expect(c.querySelector('.colhead .new-model')).not.toBeNull();
    await act(async () => {
      c.querySelector('.pg-tabs a[href="/keys"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    });
    expect(models).toHaveBeenCalledTimes(1);
  });

  it('a kind the source does not have has no tab, and the menu opens the first one it has', async () => {
    const { container: c } = await render(<AppsPage nav={{ cockpit: go, models: go }} api={appsApi} />);
    await flush();
    expect(tabs(c)).toEqual([['Apps', '/apps', 'page']]);
    expect([...c.querySelectorAll('.side-links a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Cockpit', '/'],
      ['Keys', '/models'],
    ]);
  });
});

describe('in the app', () => {
  it('Models, opened at its own address, names the agents that use a key', async () => {
    window.history.replaceState(null, '', '/models');
    const src = Object.assign(new ReplayDataSource(''), { listSecrets: async () => SECRETS, putSecret: secretsApi.put, removeSecret: secretsApi.remove, listAgents: async () => AGENTS });
    const { container: c } = await render(<App dataSource={src} />);
    await flush();
    await flush();
    await click(c.querySelector('[data-secret]'));
    expect(pane(c)!.textContent).toContain('Used byBob');
  });
});
