// @vitest-environment jsdom
// Every answer of a turn comes from the single turn's replies.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { LiveDataSource } from '../data/LiveDataSource';
import { createEmptyUsage } from '../data/turns';
import { SessionDetail, Turn } from '../types';
import { render, unmountAll } from './helpers';

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('every answer from the single turn', () => {
  it('getTurnText carries the replies', async () => {
    const replies = [
      { text: 'the table', time: '2026-11-26T14:56:49Z' },
      { text: 'the build finished', time: '2026-11-26T15:00:56Z' },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ turn: { id: 'T1', session: 's', prompt: 'p', reply: 'the build finished', replies } }), { status: 200 }))
    );
    const t = await new LiveDataSource({ baseUrl: 'http://x' }).getTurnText('s', 'T1');
    expect(t.replies).toEqual(replies);
    expect(t.reply).toBe('the build finished');
  });

  it('the chat shows each answer without the turn being opened', async () => {
    const t = {
      id: 'T1', turnNumber: 1, sessionId: 's', startedAt: '2026-11-26T14:50:00Z', prompt: 'pick', agent: 'claude', state: 'completed',
      usage: null, costUsd: null, costComplete: true, reply: 'the build finished',
      answers: [
        { text: 'the table', time: '2026-11-26T14:56:49Z' },
        { text: 'the build finished', time: '2026-11-26T15:00:56Z' },
      ],
    } as Turn;
    const s = { id: 's', title: 's', agent: 'claude', turns: 1, turnsList: [t], usage: createEmptyUsage() } as unknown as SessionDetail;
    const r = await render(<ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} />);
    expect([...r.container.querySelectorAll('.tb .m-agent')].map((e) => e.textContent?.trim())).toEqual(['the table', 'the build finished']);
  });
});
