// @vitest-environment jsdom
// AgentBus decides an agent's box and home. The form offers neither and sends
// neither, so a new agent gets what AgentBus gives and a saved one keeps its own: a
// PUT that leaves out box and home changes neither.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { agentHome } from '../data/agentHome';
import { LiveDataSource } from '../data/LiveDataSource';
import { AgentPackage } from '../data/packages';
import { Harness, SavedAgent } from '../types';
import { flush, flushTurns, render, unmountAll } from './helpers';

const HARNESSES = [{ name: 'claude', label: 'Claude Code', found: true, runners: [], access: [{ kind: 'subscription', label: 'Subscription', models: ['opus'], any_model: true }] } as Harness];
const PKG: AgentPackage = { kind: 'agent', package: 'lead', version: 1, title: 'Lead', spec: { name: 'Lead', harness: 'claude', access: 'subscription', mode: 'direct' } };
const OLD = { id: 'ag_old', name: 'Helper', harness: 'claude', access: 'subscription', mode: 'direct', home: 'person' } as SavedAgent;

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

// The form on a live source, and what it sent. The service lays a PUT over what the
// agent has, as PUT /api/v0/agents/{id} says it does for box and home.
async function form(edit?: SavedAgent) {
  const at = { agent: edit, sent: [] as { method: string; path: string; body: Record<string, unknown> }[] };
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    at.sent.push({ method: init.method!, path: new URL(input).pathname, body });
    at.agent = { ...at.agent, ...body } as SavedAgent;
    return Response.json(at.agent);
  });
  const live = new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' });
  await render(
    <AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={(f) => live.createAgent(f)} updateAgent={(id, f) => live.updateAgent(id, f)} onClose={() => undefined}
      edit={edit} loadPackages={async () => [PKG]} readPackage={async () => PKG} />,
  );
  await flushTurns(4);
  return at;
}
const save = async () => {
  await act(async () => document.querySelector<HTMLFormElement>('form.agent-form')!.requestSubmit());
  await flush();
};
// No control for either, and no word of them.
const offersNeither = () => {
  const f = document.querySelector('form.agent-form')!;
  expect(f.querySelector('[name="box"], [data-box], [data-home], [aria-label="Box"], [aria-label="Home"]')).toBeNull();
  expect(f.outerHTML).not.toMatch(/\bbox\b(?!")|\bhome\b|own setup/i);
};

describe('the box and the home of an agent', () => {
  it('are not offered, and not sent, for a new one', async () => {
    const at = await form();
    offersNeither();
    await save();
    expect(at.sent.map((x) => [x.method, x.path])).toEqual([['POST', '/api/v0/agents']]);
    expect(at.sent[0].body).not.toHaveProperty('box');
    expect(at.sent[0].body).not.toHaveProperty('home');
  });

  it.each([
    [undefined, 'person'], ['none', 'person'], ['asker', 'person'], [undefined, 'agent'], ['none', 'agent'], ['asker', 'agent'],
  ] as const)('stay as they are when a saved one is saved: box %s, home %s', async (box, home) => {
    const at = await form({ ...OLD, box, home });
    offersNeither();
    await save();
    expect(at.sent.map((x) => [x.method, x.path])).toEqual([['PUT', '/api/v0/agents/ag_old']]);
    expect(at.sent[0].body).not.toHaveProperty('box');
    expect(at.sent[0].body).not.toHaveProperty('home');
    expect([at.agent!.box, at.agent!.home]).toEqual([box, home]);
  });

  it('a home that is absent or unknown reads as the person’s', () => {
    expect((['agent', 'person', undefined, 'other'] as SavedAgent['home'][]).map((home) => agentHome({ home }))).toEqual(['agent', 'person', 'person', 'person']);
  });
});
