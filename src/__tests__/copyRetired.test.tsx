// @vitest-environment jsdom
// The service's refusals of a new copy (0.7.7), in its own words, wherever they
// reach the person: New session, a first message, and a turn that ended failed. The
// words are those of the service (queue/copyretired.go).
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { NewSessionDialog } from '../components/NewSessionDialog';
import { LiveDataSource } from '../data/LiveDataSource';
import { createEmptyUsage } from '../data/turns';
import { SavedAgent, SessionDetail, Turn } from '../types';
import { flush, folderInput, render, unmountAll } from './helpers';

const TURN =
  'Copy is retired, so no new copy was made. Your folder is unchanged and nothing was lost. ' +
  'Start a new session: it works in a scratch of its own, or in the folder when you name it.';
const AGENT =
  'agent "Builder" is saved in Copy mode, and Copy is retired, so no new copy was made and nothing was started. ' +
  'Your folder is unchanged and nothing was lost. ' +
  'To go on, set the agent to Direct (mode direct), so it works in the folder itself, ' +
  'or ask it with no folder, so it works in a scratch of its own.';
const WORKSPACE =
  'Copy is retired, so no workspace of mode copy is made any more, and none was made. ' +
  'Your folder is unchanged. Send mode direct to work in the folder itself, ' +
  'or start a session with no folder: it works in a scratch of its own.';
const CHIEF = { id: 'a_d', name: 'Chief', harness: 'claude', access: 'subscription', mode: 'direct' } as SavedAgent;
const BUILDER = { ...CHIEF, id: 'a_c', name: 'Builder', mode: 'copy' } as SavedAgent;

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

const type = async (el: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = async (form: Element) => {
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
};
const session = (turns: Turn[]) =>
  ({ id: 'p', title: 'p', agent: 'claude', agent_id: 'a_c', mode: 'direct', turns: turns.length, turnsList: turns, usage: createEmptyUsage() }) as unknown as SessionDetail;
// The service, which answers every request with this refusal.
const refuses = (words: string) => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: words }), { status: 410 }));
  return new LiveDataSource({ baseUrl: 'http://svc', token: 't' });
};

describe('a 410 for a new copy', () => {
  it('New session shows it whole, and stays open', async () => {
    const src = refuses(WORKSPACE);
    const onStart = async (req: Parameters<LiveDataSource['createWorkspace']>[0]) => void (await src.createWorkspace(req));
    const { container: c } = await render(<NewSessionDialog loadAgents={async () => [CHIEF]} savedAgents={[CHIEF]} onStart={onStart} onClose={() => {}} folders={[]} machines={[]} />);
    await type(folderInput(c), '/w');
    await submit(c.querySelector('.new-dialog')!);
    expect(c.querySelector('.nd-foot .form-error')!.textContent).toBe(WORKSPACE);
  });

  it('a first message shows it whole on the message, which can be edited', async () => {
    const src = refuses(AGENT);
    const onSend = (prompt: string, _agent: string | undefined, key: string) => src.startSession({ agent: 'a_c', folder: '/w', prompt, idempotency_key: key });
    const { container: c } = await render(
      <ConvoColumn session={session([])} resumable selectedTurn={null} onSelectTurn={() => {}} agents={[BUILDER]} onSend={onSend} />,
    );
    await type(c.querySelector<HTMLTextAreaElement>('#input')!, 'build it');
    await submit(c.querySelector('#c-reply form')!);
    const failed = c.querySelector('.tb.pending.failed')!;
    expect(failed.querySelector('.form-error')!.textContent).toBe(AGENT);
    expect(failed.querySelector('.pend-back')).not.toBeNull();
  });
});

it('a turn that ended failed for it says why, whole', async () => {
  const turn = {
    id: 'T1', turnNumber: 1, sessionId: 'p', startedAt: '2026-12-29T07:00:00Z', endedAt: '2026-12-29T07:00:01Z', prompt: 'go on', agent: 'claude', agentId: 'a_c',
    state: 'failed', outcome: 'failed', error: TURN, usage: null, costUsd: null, costComplete: true,
  } as unknown as Turn;
  const { container: c } = await render(<ConvoColumn session={session([turn])} resumable selectedTurn={null} onSelectTurn={() => {}} agents={[BUILDER]} onSend={vi.fn()} />);
  expect(c.querySelector('.tb')!.textContent).toContain(TURN);
});
