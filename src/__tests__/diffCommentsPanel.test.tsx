// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ApplyPanel } from '../components/Changes';
import type { QueueSource } from '../data/jobs';
import type { ApplyPreview } from '../types';
import { click, ev, flush, liveReplay, render, unmountAll, until, untilPopstate } from './helpers';

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

const preview: ApplyPreview = {
  session: 'c1', isolated: true, unapplied: true, turn: 'T1', count: 1, conflicts: [],
  files: [{ path: 'a.txt', change: 'modified', diff: '@@ -4,2 +4,2 @@\n top\n-one\n+two\n' }],
};

const button = (c: ParentNode, text: string) => Array.from(c.querySelectorAll('button')).find((b) => b.textContent === text);
const boxes = (c: ParentNode) => Array.from(c.querySelectorAll<HTMLTextAreaElement>('.ch-note textarea'));
const line = (c: ParentNode, label: string) => c.querySelector(`button[aria-label="Comment on ${label}"]`);
const draft = (c: ParentNode) => c.querySelector<HTMLTextAreaElement>('#c-reply #input')!;

async function type(el: HTMLTextAreaElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('edits, removes and adds the written comments together, keeping each side and its quote', async () => {
  const add = vi.fn();
  const { container: c } = await render(<ApplyPanel preview={preview} onAddComments={add} />);
  await click(line(c, 'line 4'));
  expect(document.activeElement).toBe(boxes(c)[0]);
  await type(boxes(c)[0], 'skip');
  await click(button(c, 'Remove'));
  expect(button(c, 'Add to message')).toBeUndefined();
  await click(line(c, 'removed line 5'));
  await type(boxes(c)[0], 'why?');
  await click(line(c, 'removed line 5'));
  await type(boxes(c)[0], 'keep this');
  await click(line(c, 'added line 5'));
  await type(boxes(c)[1], 'why two?');
  await click(line(c, 'line 4'));
  await click(button(c, 'Add to message'));
  expect(add.mock.calls).toEqual([['1. a.txt:5 (removed)\n> -one\nkeep this\n\n2. a.txt:5 (added)\n> +two\nwhy two?']]);
  expect(boxes(c)).toHaveLength(0);
});

async function app(queue?: QueueSource) {
  const sendMessage = vi.fn();
  let current = preview;
  const lr = liveReplay([
    ev({ session: 'c1', kind: 'session.registered', agent: 'claude', folder: '/w' }),
    ev({ session: 'c1', kind: 'turn.started', turn: 'T1', exchange: 'x', text: 'edit' }),
    ev({ session: 'c1', kind: 'turn.completed', turn: 'T1', exchange: 'x', outcome: 'finished' }),
  ], {
    sendMessage,
    stopTurn: async () => 'stopping' as const,
    getWorkspaceChanges: async () => current,
    applyWorkspace: vi.fn(),
  });
  const full = <T extends { id: string }>(list: T[]) => list.map((s) => ({ ...s, workspace: 'ws', sandbox: true, resumable: !queue }));
  const { container: c } = await render(<App queue={queue} dataSource={{
    ...lr.source,
    getSessions: async () => full(await lr.source.getSessions!()),
    subscribe: (cb, snap, st) => lr.source.subscribe!(cb, (sessions, x) => snap?.(full(sessions), x), st),
  }} />);
  await until(() => !!c.querySelector('.ab-review'), 'Changes');
  if (c.querySelector('#app[data-column="sessions"]')) await click(c.querySelector('#sessions [data-session="c1"]'));
  await click(c.querySelector('.ab-review'));
  const clearFiles = async () => {
    current = { ...preview, unapplied: false, files: [], count: 0 };
    await act(async () => lr.push(ev({ seq: 20, session: 'c1', kind: 'turn.changed', turn: 'T1' })));
    await until(() => !!c.querySelector('.ch-moved'), 'the original quote');
  };
  return { c, sendMessage, clearFiles };
}

it('keeps notes through closing the panel and adds them to the draft without sending', async () => {
  const { c, sendMessage } = await app();
  await type(draft(c), 'Please fix');
  await click(line(c, 'added line 5'));
  await type(boxes(c)[0], 'why two?');
  await click(c.querySelector('.p-close'));
  await click(c.querySelector('.ab-review'));
  expect(boxes(c)[0].value).toBe('why two?');
  await click(button(c, 'Add to message'));
  expect(draft(c).value).toBe('Please fix\n\n1. a.txt:5 (added)\n> +two\nwhy two?');
  expect(sendMessage).not.toHaveBeenCalled();
  await click(c.querySelector('.ab-review'));
  expect(boxes(c)).toHaveLength(0);
});

it('follows Send even when the queue still lists a cancelled turn', async () => {
  const { c } = await app({
    address: 'http://cockpit.test',
    listTurns: async () => [{ id: 'Q', session: 'c1', agent: 'claude', folder: '/w', state: 'submitted', asked: '2026-12-01T10:00:00Z' }],
    stop: async () => {},
  });
  await until(() => !!c.querySelector('.pend-cancel'), 'the queued turn');
  expect(line(c, 'added line 5')).not.toBeNull();
  await click(c.querySelector('.pend-cancel'));
  await flush();
  expect(draft(c).disabled).toBe(true);
  expect(line(c, 'added line 5')).toBeNull();
});

it('keeps the original quote reachable after the last file disappears', async () => {
  const { c, clearFiles } = await app();
  await click(line(c, 'added line 5'));
  await type(boxes(c)[0], 'why two?');
  await clearFiles();
  await click(c.querySelector('.p-close'));
  await click(c.querySelector('.ab-review'));
  expect(boxes(c)[0].value).toBe('why two?');
  await click(button(c, 'Add to message'));
  expect(draft(c).value).toBe('1. a.txt:5 (added) · line changed\n> +two\nwhy two?');
  expect(c.querySelector('.ab-review')).toBeNull();
});

it('returns to the draft on a phone', async () => {
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: media.includes('max-width') }));
  const { c } = await app();
  await click(line(c, 'added line 5'));
  await type(boxes(c)[0], 'why two?');
  await untilPopstate(() => click(button(c, 'Add to message')), 'return to conversation');
  expect(c.querySelector<HTMLElement>('#app')!.dataset.column).toBe('convo');
  expect(draft(c).value).toContain('why two?');
});
