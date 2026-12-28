// @vitest-environment jsdom
// The label next to the message box: one short line, with the longer detail
// on hover, reachable by keyboard.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { DataSource, SavedAgent } from '../types';
import { MAY_FOLDER, MAY_NONE } from '../words';
import { ev, flushTurns, liveReplay, render, until } from './helpers';

const WRITER: SavedAgent = { id: 'a_writer', name: 'Writer', harness: 'claude', access: 'subscription', mode: 'direct', key_id: 'key_00000000000000dd' };

const events = [
  ev({ seq: 1, session: 's1', kind: 'turn.started', turn: 'T1', text: 'hi', agent: 'claude', agent_id: 'a_writer', folder: '/w' }),
  ev({ seq: 2, session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
  ev({ seq: 3, session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'ok' }),
  ev({ seq: 4, session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
];

function source(over: Partial<DataSource> = {}): DataSource {
  const base = liveReplay(events).source;
  return {
    ...base,
    getSessions: async () => (await base.getSessions()).map((s) => ({ ...s, resumable: true, mode: 'direct' as const, agent_id: 'a_writer' })),
    subscribe: (cb, snap) =>
      base.subscribe!(cb, (list, c) => snap?.(list.map((s) => ({ ...s, resumable: true, mode: 'direct' as const, agent_id: 'a_writer' })), c)),
    listAgents: async () => [WRITER],
    sendMessage: async (id: string) => ({ session: id, turn: 'T2', state: 'working' as const }),
    ...over,
  };
}

async function open(data: DataSource) {
  const r = await render(<App dataSource={data} />);
  await flushTurns();
  await until(() => r.container.querySelector('#input') !== null, 'the message box');
  await flushTurns();
  expect(r.container.querySelector('#c-reply .may-do'), 'the label next to the message box').not.toBeNull();
  return r;
}

const label = (c: HTMLElement) => c.querySelector('#c-reply .may-do') as HTMLElement;

async function type(el: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('the message box label', () => {
  it('sits next to the message box and can be reached by keyboard', async () => {
    const r = await open(source());
    const el = label(r.container);
    expect(el.textContent).toBe(MAY_FOLDER);
    expect(el.textContent).not.toMatch(/allowed|key/i);
    expect(el.tabIndex).toBe(0);
    expect(el.getAttribute('title')).toBeNull();
    expect(el.getAttribute('aria-label')).toMatch(/temporary and tool folders/);
    expect(el.getAttribute('aria-label')).toContain(MAY_FOLDER);
    expect(el.getAttribute('data-hover')).toMatch(/temporary and tool folders/);
    r.unmount();
  });

  it('changes for a "!" command', async () => {
    const r = await open(source());
    await type(r.container.querySelector('#input') as HTMLTextAreaElement, '!ls');
    await until(() => label(r.container).textContent === MAY_NONE, 'the command label');
    expect(label(r.container).textContent).not.toMatch(/allowed|key/i);
    r.unmount();
  });
});
