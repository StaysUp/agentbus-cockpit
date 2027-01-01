// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { App } from '../App';
import { ContextTab, LONG_CHARS } from '../components/ContextTab';
import { ReplayDataSource } from '../data/ReplayDataSource';
import {
  adjustMadeOf,
  blocksOf,
  FALLBACK_IMAGE_TOKENS,
  imageDimensions,
  layoutContext,
  pieceApproxTokens,
  resizedDimensions,
  splitReplayed,
  sum,
  turnInfo,
  TurnInfo,
} from '../data/context';
import { CallContext, ContextPiece, DataSource } from '../types';
import { LOADING } from '../words';
import { click, ev, flush, jsonl, render, openCall } from './helpers';

// A piece as the API sends it. size is the json's length here; the API's
// is the stored bytes, which the tab shows as given.
function piece(kind: string, label: string, json: unknown, size?: number): ContextPiece {
  const raw = JSON.stringify(json);
  return { kind, label, hash: `h-${raw.length}-${label}`, size: size ?? raw.length, approx_tokens: Math.round((size ?? raw.length) / 2.66), json };
}

const user = (content: unknown) => piece('message', 'user', { role: 'user', content });
const assistant = (text: string) => piece('message', 'assistant', { role: 'assistant', content: [{ type: 'text', text }] });
const sysMsg = (text: string) =>
  piece('message', 'system', { role: 'system', content: [{ type: 'text', text }, { type: 'tool_addition', tool: { name: 'X' } }] });

// Claude Code's order: messages, then the system blocks, then the tools.
function ctx(pieces: ContextPiece[], extra: Partial<CallContext> = {}): CallContext {
  return {
    exchange: 'x',
    session: 'rp',
    vendor: 'anthropic',
    size: pieces.reduce((n, p) => n + p.size, 0),
    stop_reason: 'end_turn',
    request: { model: 'claude-opus-5-5', max_tokens: 128000, stream: true },
    reply: piece('message', 'assistant', { role: 'assistant', content: [{ type: 'text', text: 'All three are TypeScript.' }] }),
    pieces: [
      ...pieces,
      piece('system', 'text', { type: 'text', text: 'You are a Claude agent.' }),
      piece('tool', 'Bash', { name: 'Bash', description: 'Runs a command', input_schema: {} }),
      piece('tool', 'Read', { name: 'Read', description: 'Reads a file', input_schema: {} }),
    ],
    ...extra,
  };
}

// Turn 2 of a session replays turn 1's history (two messages) in front of
// its own message and Claude Code's system message.
const replayedCall = ctx([
  user([
    { type: 'text', text: '<system-reminder>\nCodebase instructions\n</system-reminder>' },
    { type: 'text', text: 'what projects are here?' },
  ]),
  assistant('There are two directories.'),
  user('what language is the frontend?'),
  sysMsg('SessionStart hook additional context: hooks'),
]);

const firstCall = ctx([
  user([
    { type: 'text', text: '<system-reminder>\nCodebase instructions\n</system-reminder>' },
    { type: 'text', text: 'hi' },
  ]),
  sysMsg('SessionStart hook additional context: hooks\n\n# Environment\nPlatform: darwin'),
]);

// Answers like the service: full=false leaves out every json.
function loader(answers: Record<string, CallContext | Error>) {
  const calls: string[] = [];
  const turns: string[] = [];
  const load = async (turn: string, x: string, full: boolean): Promise<CallContext> => {
    turns.push(turn);
    calls.push(`${x}:${full}`);
    const a = answers[x];
    if (!a) throw new Error('404: no request body is stored for this call');
    if (a instanceof Error) throw a;
    if (full) return a;
    const strip = ({ json: _json, ...rest }: ContextPiece) => rest;
    return { ...a, pieces: a.pieces.map(strip), reply: a.reply && strip(a.reply) };
  };
  return { load, calls, turns };
}

function events() {
  return [
    ev({ seq: 1, session: 'rp', kind: 'session.registered', agent: 'claude', folder: '/work/rp' }),
    ev({ seq: 2, session: 'rp', kind: 'turn.started', turn: 'T1', text: 'what projects are here?' }),
    ev({ seq: 3, session: 'rp', kind: 'model.requested', turn: 'T1', exchange: 'x1', model: 'claude-opus-5-5' }),
    ev({ seq: 4, session: 'rp', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, stop_reason: 'end_turn', text: 'There are two directories.' }),
    ev({ seq: 5, session: 'rp', kind: 'turn.completed', turn: 'T1', outcome: 'finished' }),
    ev({ seq: 6, session: 'rp', kind: 'turn.started', turn: 'T2', text: 'what language is the frontend?', continuity: 'replay', replay_from: 'T1' }),
    ev({ seq: 7, session: 'rp', kind: 'model.requested', turn: 'T2', exchange: 'x2', model: 'claude-opus-5-5', replayed: 2 }),
    ev({ seq: 8, session: 'rp', kind: 'model.responded', turn: 'T2', exchange: 'x2', status: 200, stop_reason: 'end_turn', text: 'All three are TypeScript.' }),
    ev({ seq: 9, session: 'rp', kind: 'turn.completed', turn: 'T2', outcome: 'finished' }),
  ];
}

const titles = (root: Element, sel = ':scope > .ctx-fold') =>
  Array.from(root.querySelectorAll(sel)).map((f) => f.querySelector('.ctx-title')!.textContent);

describe('Context tab', () => {
  it('lays out system, tools, then messages, with the replayed ones first', () => {
    const l = layoutContext(replayedCall, { replayed: 2, continuity: 'replay' });
    expect(l.system).toHaveLength(1);
    expect(l.tools.map((t) => t.piece.label)).toEqual(['Bash', 'Read']);
    expect(l.messages.map((m) => [m.role, m.part, m.claudeCode])).toEqual([
      ['user', 'replayed', false],
      ['assistant', 'replayed', false],
      ['user', 'new', false],
      ['system', 'turn', true],
    ]);
    // More replayed than there are messages: clamped, never past the end.
    expect(layoutContext(replayedCall, { replayed: 99 }).replayed).toBe(4);
    // The vendor's resume marks no message as the new one.
    expect(layoutContext(replayedCall, { continuity: 'resume' }).messages.some((m) => m.part === 'new')).toBe(false);
  });

  it('a replayed call: the history is marked "Turn 1" and folded, the new message open', async () => {
    const { load, calls, turns } = loader({ x2: replayedCall, x1: firstCall });
    const base = new ReplayDataSource(jsonl(events()));
    const source: DataSource = {
      getSessions: () => base.getSessions(),
      getTurns: (id) => base.getTurns(id),
      getTurn: (s, t) => base.getTurn(s, t),
      getCallContext: load,
    };
    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();
    const q = (s: string) => r.container.querySelector(s);
    const qa = (s: string) => Array.from(r.container.querySelectorAll(s));

    await openCall(r.container, 1, 0);
    await click(qa('#d-tabs .tab').find((t) => t.textContent === 'Context'));
    await flush();
    await flush();

    // The outline first, then the whole call (it is small).
    expect(calls).toEqual(['x2:false', 'x2:true']);
    // The call is read by its turn: GET /api/v0/turns/T2/calls/x2.
    expect(turns).toEqual(['T2', 'T2']);
    const body = q('#d-body .ctx')!;
    expect(titles(body)).toEqual([
      'System',
      'Tools',
      'Turn 1',
      '#2 usernew message',
      '#3 systemClaude Code',
      'Other fields',
      'assistantend_turn',
    ]);

    const replayed = body.querySelector(':scope > .ctx-fold.replayed')!;
    expect(replayed.classList.contains('open')).toBe(false);
    expect(replayed.querySelector('.ctx-meta')!.textContent).toContain('2 messages');
    // Folded: the history's words are not on the page.
    expect(body.textContent).not.toContain('There are two directories.');

    // The new message is open with its words; Claude Code's message is folded.
    const fresh = body.querySelector(':scope > .ctx-fold.msg-new')!;
    expect(fresh.classList.contains('open')).toBe(true);
    expect(fresh.textContent).toContain('what language is the frontend?');
    expect(body.querySelector(':scope > .ctx-fold.cc')!.classList.contains('open')).toBe(false);
    expect(body.textContent).not.toContain('SessionStart hook');

    // The reply is at the end, open.
    expect(body.querySelector(':scope > .ctx-fold.reply-piece')!.textContent).toContain('All three are TypeScript.');

    // Sizes in bytes, and the service's token estimate marked as one.
    expect(fresh.querySelector('.ctx-meta')!.textContent).toMatch(/\d+ B≈\d+ tok/);

    // Open the history: its messages, the person's reminder folded inside.
    await click(replayed.querySelector('.ctx-row'));
    expect(replayed.textContent).toContain('turn 1');
    expect(titles(replayed.querySelector('.ctx-inner')!)).toEqual(['#0 user', '#1 assistant']);
    await click(replayed.querySelectorAll('.ctx-inner > .ctx-fold > .ctx-row')[0]);
    const first = replayed.querySelectorAll('.ctx-inner > .ctx-fold')[0];
    expect(first.textContent).toContain('what projects are here?');
    expect(titles(first.querySelector('.ctx-blocks')!)).toEqual(['Claude Code text', 'text']);
    expect(first.textContent).not.toContain('Codebase instructions');
    r.unmount();
  });

  it('a first-turn call has no replayed part, and its first message is the new one', async () => {
    const { load } = loader({ x: firstCall });
    const r = await render(<ContextTab turn="T1" exchange="x" load={load} />);
    await flush();
    await flush();
    const body = r.container.querySelector('.ctx')!;
    expect(body.querySelector('.ctx-fold.replayed')).toBeNull();
    expect(body.textContent).not.toContain('replayed');
    expect(titles(body)).toEqual(['System', 'Tools', '#0 usernew message', '#1 systemClaude Code', 'Other fields', 'assistantend_turn']);
    const fresh = body.querySelector('.ctx-fold.msg-new')!;
    // The person's words open; the reminder Claude Code put in front folded.
    expect(fresh.textContent).toContain('hi');
    expect(fresh.textContent).not.toContain('Codebase instructions');
    r.unmount();
  });

  it('names a single piece and a single tool in the singular', async () => {
    const call: CallContext = {
      exchange: 'x',
      vendor: 'anthropic',
      size: 100,
      pieces: [piece('tool', 'Read', { name: 'Read', description: 'Reads a file', input_schema: {} }, 100)],
    };
    const { load } = loader({ x: call });
    const r = await render(<ContextTab turn="T1" exchange="x" load={load} />);
    await flush();
    await flush();
    const body = r.container.querySelector('.ctx')!;
    // The second span of ctx-sum holds "{count} piece(s), {bytes}".
    const pieceSpan = body.querySelectorAll('.ctx-sum > span')[1]!;
    expect(pieceSpan.textContent).toMatch(/^1 piece,/);
    // The Tools fold meta's first span holds "{count} tool(s)".
    const tools = Array.from(body.querySelectorAll(':scope > .ctx-fold')).find(
      (f) => f.querySelector('.ctx-title')?.textContent === 'Tools',
    )!;
    const toolSpan = tools.querySelector('.ctx-meta > span')!;
    expect(toolSpan.textContent).toBe('1 tool');
    r.unmount();
  });

  it('a tool result with no content is empty, not the word "undefined"', async () => {
    // The Messages API lets a tool_result leave content out.
    const call = ctx([user([{ type: 'tool_result', tool_use_id: 't' }])]);
    const { load } = loader({ x: call });
    const r = await render(<ContextTab turn="T1" exchange="x" load={load} />);
    await flush();
    await flush();
    const fresh = r.container.querySelector('.ctx-fold.msg-new')!;
    expect(fresh.querySelector('.ctx-blocks .ctx-meta')!.textContent).toBe('0 chars');
    expect(fresh.textContent).not.toContain('undefined');
    r.unmount();
  });

  it('a large block opens cut, and shows the rest in pages', async () => {
    const big = 'line of output\n'.repeat(20_000); // 300,000 chars
    const call = ctx([user([{ type: 'tool_result', tool_use_id: 't', content: big }])]);
    const { load } = loader({ x: call });
    const r = await render(<ContextTab turn="T1" exchange="x" load={load} />);
    await flush();
    await flush();
    const fresh = r.container.querySelector('.ctx-fold.msg-new')!;
    // The message's one block opens, cut to its start: 600 of 300,000 chars.
    expect(fresh.querySelector('.ctx-blocks .ctx-meta')!.textContent).toContain(`${(300_000).toLocaleString()} chars`);
    const pre = () => fresh.querySelector('.ctx-text')!.textContent!;
    expect(pre().length).toBeLessThan(LONG_CHARS);
    const more = () => fresh.querySelector('.ctx-more') as HTMLElement | null;
    expect(more()!.textContent).toContain(`${(299_400).toLocaleString()} left`);
    await click(more());
    expect(pre().length).toBe(100_600 + 1);
    await click(more());
    await click(more());
    expect(pre()).toBe(big);
    expect(more()).toBeNull();
    r.unmount();
  });

  it('a cut never ends in half an emoji, at the start or at a page end', async () => {
    const half = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    const big = `${'a'.repeat(599)}🚀${'b'.repeat(99_998)}🚀${'c'.repeat(2_000)}`;
    const call = ctx([user([{ type: 'tool_result', tool_use_id: 't', content: big }])]);
    const { load } = loader({ x: call });
    const r = await render(<ContextTab turn="T1" exchange="x" load={load} />);
    await flush();
    await flush();
    const fresh = r.container.querySelector('.ctx-fold.msg-new')!;
    const pre = () => fresh.querySelector('.ctx-text')!.textContent!;
    const more = () => fresh.querySelector('.ctx-more') as HTMLElement | null;
    expect(half.test(pre())).toBe(false);
    expect(pre()).toBe(`${'a'.repeat(599)}…`);
    expect(more()!.textContent).toContain(`${(big.length - 599).toLocaleString()} left`);
    await click(more());
    expect(half.test(pre())).toBe(false);
    expect(pre().endsWith(`${'b'.repeat(10)}…`)).toBe(true);
    await click(more());
    expect(pre()).toBe(big);
    expect(more()).toBeNull();
    r.unmount();
  });

  it('a large request waits for a click before reading its text', async () => {
    const call = ctx([user('a short question')]);
    call.size = 5_000_000;
    const { load, calls } = loader({ x: call });
    const r = await render(<ContextTab turn="T1" exchange="x" load={load} />);
    await flush();
    await flush();
    // The outline only: the open message offers the read instead of starting it.
    expect(calls).toEqual(['x:false']);
    const fresh = () => r.container.querySelector('.ctx-fold.msg-new')!;
    expect(fresh().textContent).toContain(`Read the text (${(5_000_000).toLocaleString()} B for the whole call)`);
    await click(fresh().querySelector('.ctx-more'));
    await flush();
    expect(calls).toEqual(['x:false', 'x:true']);
    expect(fresh().textContent).toContain('a short question');
    r.unmount();
  });

  it.each(['.ctx-sum', '.msg-new'])('Read the text in %s retries after a failed read', async (row) => {
    const call = ctx([user('a short question')], { size: 5_000_000 });
    const answers: Record<string, CallContext | Error> = { x: call };
    const { load, calls } = loader(answers);
    const r = await render(<ContextTab turn="T1" exchange="x" load={load} />);
    await flush();
    const read = () => r.container.querySelector(`${row} .ctx-more`);

    answers.x = new Error('503: temporarily unavailable');
    await click(read());
    expect(calls).toEqual(['x:false', 'x:true']);
    expect(r.container.textContent).toContain('The text could not be read: 503: temporarily unavailable');
    expect(read()?.textContent).toContain('Read the text');

    answers.x = call;
    await click(read());
    expect(calls).toEqual(['x:false', 'x:true', 'x:true']);
    expect(r.container.querySelector('.ctx-err')).toBeNull();
    expect(r.container.querySelector('.msg-new')!.textContent).toContain('a short question');
    r.unmount();
  });

  it.each(['fails', 'succeeds'])('a newer read stays pending when an older read of the same call %s', async (outcome) => {
    const call = ctx([user('a short question')], { size: 5_000_000 });
    const { load: outline } = loader({ x: call, y: { ...call, exchange: 'y' } });
    const reads: { resolve: (ctx: CallContext) => void; reject: (err: Error) => void }[] = [];
    const load: typeof outline = (turn, exchange, full) =>
      full ? new Promise<CallContext>((resolve, reject) => reads.push({ resolve, reject })) : outline(turn, exchange, false);
    const tab = (exchange: string) => <ContextTab turn="T1" exchange={exchange} load={load} />;
    const r = await render(tab('x'));
    const read = () => r.container.querySelector('.ctx-sum .ctx-more');

    await click(read());
    await act(async () => r.root.render(tab('y')));
    await act(async () => r.root.render(tab('x')));
    await click(read());
    expect(reads).toHaveLength(2);

    await act(async () => {
      if (outcome === 'fails') reads[0].reject(new Error('late failure'));
      else reads[0].resolve(call);
    });
    expect(read()).toBeNull();
    expect(r.container.querySelector('.ctx-err')).toBeNull();
    expect(r.container.querySelector('.ctx-sum')!.textContent).toContain(LOADING);

    await act(async () => reads[1].resolve(call));
    expect(r.container.querySelector('.msg-new')!.textContent).toContain('a short question');
    r.unmount();
  });

  it('shows the endpoint error plainly', async () => {
    const { load } = loader({});
    const r = await render(<ContextTab turn="T1" exchange="gone" load={load} />);
    await flush();
    const err = r.container.querySelector('.bad')!;
    expect(err.textContent).toBe('The request could not be read: 404: no request body is stored for this call');
    r.unmount();
  });

  it('says so when the source keeps no request bodies', async () => {
    const r = await render(<ContextTab turn="T1" exchange="x" />);
    expect(r.container.textContent).toContain('keeps no request bodies');
    r.unmount();
  });
});


describe('Replayed history split by turn', () => {
  const T = (o: Partial<TurnInfo>): TurnInfo => ({ resumed: false, recovered: false, ...o });
  const lookup = (m: Record<string, TurnInfo>) => async (id: string) => m[id];

  it('reads a turn from its events', () => {
    expect(turnInfo([{ kind: 'turn.started' }])).toEqual({ replayFrom: undefined, resumed: false, recovered: false, replayed: 0 });
    expect(
      turnInfo([
        { kind: 'turn.started', continuity: 'replay', replay_from: ' T1 ' },
        { kind: 'model.requested', replayed: 3 },
      ])
    ).toEqual({ replayFrom: 'T1', resumed: false, recovered: false, replayed: 3 });
    expect(turnInfo([{ kind: 'turn.started', continuity: 'resume' }]).replayed).toBeUndefined();
  });

  it('a 3-turn chain: turn 3 had 8 from turn 2, turn 2 had 3 from turn 1', async () => {
    const g = await splitReplayed(8, 'T2', lookup({ T2: T({ replayFrom: 'T1', replayed: 3 }), T1: T({ replayed: 0 }) }));
    expect(g).toEqual([
      { kind: 'turn', turnId: 'T1', from: 0, to: 3 },
      { kind: 'turn', turnId: 'T2', from: 3, to: 8 },
    ]);
  });

  it('a first turn: one group, no walk further', async () => {
    expect(await splitReplayed(2, 'T1', lookup({ T1: T({ replayed: 0 }) }))).toEqual([{ kind: 'turn', turnId: 'T1', from: 0, to: 2 }]);
    expect(await splitReplayed(0, 'T1', lookup({}))).toEqual([]);
  });

  it('a resumed turn ends the chain; what is before it stays earlier history', async () => {
    const g = await splitReplayed(8, 'T3', lookup({ T3: T({ replayFrom: 'T2', replayed: 5 }), T2: T({ resumed: true }) }));
    expect(g.map((x) => [x.kind, x.turnId, x.from, x.to])).toEqual([
      ['earlier', undefined, 0, 5],
      ['turn', 'T3', 5, 8],
    ]);
    expect(g[0].why).toContain('resume');
  });

  it('a recovered turn ends the chain after its own messages', async () => {
    const g = await splitReplayed(
      8,
      'T3',
      lookup({ T3: T({ replayFrom: 'T2', replayed: 4, recovered: true }), T2: T({ replayed: 0 }) })
    );
    expect(g.map((x) => [x.kind, x.turnId, x.from, x.to])).toEqual([
      ['earlier', undefined, 0, 4],
      ['turn', 'T3', 4, 8],
    ]);
  });

  it('missing events, a missing count or an impossible one are never guessed', async () => {
    expect((await splitReplayed(5, 'T9', lookup({}))).map((x) => x.kind)).toEqual(['earlier']);
    expect((await splitReplayed(5, 'T2', lookup({ T2: T({ replayFrom: 'T1' }) }))).map((x) => x.kind)).toEqual(['earlier']);
    expect((await splitReplayed(5, 'T2', lookup({ T2: T({ replayFrom: 'T1', replayed: 9 }) }))).map((x) => x.kind)).toEqual(['earlier']);
    expect(await splitReplayed(5, undefined, lookup({}))).toEqual([{ kind: 'earlier', from: 0, to: 5, why: expect.any(String) }]);
  });
});

describe('Context tab, a three-turn chain', () => {
  const msgs = (n: number) => Array.from({ length: n }, (_, i) => (i % 2 === 0 ? user(`m${i}`) : assistant(`m${i}`)));
  // Eight replayed: 3 from turn 1, 5 from turn 2.
  const call3 = ctx([...msgs(8), user('third question'), sysMsg('hook')]);
  const evs = [
    ev({ seq: 1, session: 'ch', kind: 'session.registered', agent: 'claude', folder: '/work/ch' }),
    ev({ seq: 2, session: 'ch', kind: 'turn.started', turn: 'T1', text: 'one' }),
    ev({ seq: 3, session: 'ch', kind: 'model.requested', turn: 'T1', exchange: 'y1', model: 'm' }),
    ev({ seq: 4, session: 'ch', kind: 'model.responded', turn: 'T1', exchange: 'y1', status: 200, stop_reason: 'end_turn', text: 'a' }),
    ev({ seq: 5, session: 'ch', kind: 'turn.completed', turn: 'T1', outcome: 'finished' }),
    ev({ seq: 6, session: 'ch', kind: 'turn.started', turn: 'T2', text: 'two', continuity: 'replay', replay_from: 'T1' }),
    ev({ seq: 7, session: 'ch', kind: 'model.requested', turn: 'T2', exchange: 'y2', model: 'm', replayed: 3 }),
    ev({ seq: 8, session: 'ch', kind: 'model.responded', turn: 'T2', exchange: 'y2', status: 200, stop_reason: 'end_turn', text: 'b' }),
    ev({ seq: 9, session: 'ch', kind: 'turn.completed', turn: 'T2', outcome: 'finished' }),
    ev({ seq: 10, session: 'ch', kind: 'turn.started', turn: 'T3', text: 'three', continuity: 'replay', replay_from: 'T2' }),
    ev({ seq: 11, session: 'ch', kind: 'model.requested', turn: 'T3', exchange: 'y3', model: 'm', replayed: 8 }),
    ev({ seq: 12, session: 'ch', kind: 'model.responded', turn: 'T3', exchange: 'y3', status: 200, stop_reason: 'end_turn', text: 'c' }),
    ev({ seq: 13, session: 'ch', kind: 'turn.completed', turn: 'T3', outcome: 'finished' }),
  ];

  it('folds one group per earlier turn, oldest first, with counts', async () => {
    const { load } = loader({ y3: call3 });
    const base = new ReplayDataSource(jsonl(evs));
    const source: DataSource = {
      getSessions: () => base.getSessions(),
      getTurns: (id) => base.getTurns(id),
      getTurn: (s, t) => base.getTurn(s, t),
      getCallContext: load,
    };
    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();
    const qa = (s: string) => Array.from(r.container.querySelectorAll(s));
    await openCall(r.container, 2, 0);
    await click(qa('#d-tabs .tab').find((t) => t.textContent === 'Context'));
    for (let i = 0; i < 5; i++) await flush();
    const body = r.container.querySelector('#d-body .ctx')!;
    const folds = Array.from(body.querySelectorAll(':scope > .ctx-fold.replayed'));
    expect(folds.map((f) => f.querySelector('.ctx-title')!.textContent)).toEqual(['Turn 1', 'Turn 2']);
    expect(folds.map((f) => f.querySelector('.ctx-meta')!.textContent)).toEqual([
      expect.stringContaining('3 messages'),
      expect.stringContaining('5 messages'),
    ]);
    expect(body.textContent).not.toContain('holds the turns before');
    r.unmount();
  });
});

function bytesToB64(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes));
}

function fakePng(width: number, height: number, extraB64 = 0): string {
  const b = [
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
    (width >>> 24) & 0xff, (width >>> 16) & 0xff, (width >>> 8) & 0xff, width & 0xff,
    (height >>> 24) & 0xff, (height >>> 16) & 0xff, (height >>> 8) & 0xff, height & 0xff,
  ];
  return bytesToB64(b) + 'A'.repeat(extraB64);
}

function fakeJpeg(width: number, height: number): string {
  return bytesToB64([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ]);
}

function fakeGif(width: number, height: number): string {
  return bytesToB64([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
    width & 0xff, (width >> 8) & 0xff,
    height & 0xff, (height >> 8) & 0xff,
  ]);
}

function fakeWebpLossless(width: number, height: number): string {
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  return bytesToB64([
    0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50,
    0x56, 0x50, 0x38, 0x4c,
    0x00, 0x00, 0x00, 0x00,
    0x2f,
    bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >> 24) & 0xff,
  ]);
}

describe('Image token estimation', () => {
  it('reads pixel dimensions from PNG, JPEG, GIF, and WebP base64 headers', () => {
    expect(imageDimensions(fakePng(960, 2700))).toEqual({ width: 960, height: 2700 });
    expect(imageDimensions(fakeJpeg(800, 600))).toEqual({ width: 800, height: 600 });
    expect(imageDimensions(fakeGif(400, 300))).toEqual({ width: 400, height: 300 });
    expect(imageDimensions(fakeWebpLossless(1000, 500))).toEqual({ width: 1000, height: 500 });
    expect(imageDimensions('not-valid-image-data')).toBeNull();
  });

  it('scales large screenshots down to the model limit and estimates ~1,900 tokens for 960x2700', () => {
    const r = resizedDimensions(960, 2700);
    expect(r).toEqual({ width: 711, height: 2000 });
    expect(Math.round((r.width * r.height) / 750)).toBe(1896);

    const data = fakePng(960, 2700, 196_800);
    const imgMsg = user([
      { type: 'text', text: 'check this screenshot' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data } },
    ]);
    // Server overstatement from base64 bytes (~74,000 tokens).
    expect(imgMsg.approx_tokens!).toBeGreaterThan(70_000);

    const est = pieceApproxTokens(imgMsg, 'anthropic')!;
    expect(est).toBeGreaterThan(1800);
    expect(est).toBeLessThan(2100);
  });

  it('handles screenshots inside tool_result and OpenAI input_image blocks', () => {
    const data = fakePng(960, 2700, 196_800);
    const toolResMsg = user([
      {
        type: 'tool_result',
        tool_use_id: 'tu_1',
        content: [
          { type: 'text', text: 'Captured page' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data } },
        ],
      },
    ]);
    const est = pieceApproxTokens(toolResMsg, 'anthropic')!;
    expect(est).toBeGreaterThan(1800);
    expect(est).toBeLessThan(2100);

    const codexMsg = piece('input_item', 'user', {
      type: 'message',
      role: 'user',
      content: [{ type: 'input_image', image_url: `data:image/png;base64,${data}` }],
    });
    const codexEst = pieceApproxTokens(codexMsg, 'openai')!;
    expect(codexEst).toBeGreaterThan(1000);
    expect(codexEst).toBeLessThan(2000);
  });

  it('falls back cleanly when an image block lacks readable dimensions', () => {
    const badImg = user([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA'.repeat(50_000) } },
    ]);
    const est = pieceApproxTokens(badImg, 'anthropic')!;
    expect(est).toBeGreaterThanOrEqual(FALLBACK_IMAGE_TOKENS);
    expect(est).toBeLessThan(2000);
  });

  it('leaves text-only estimates completely unchanged, even when tool arguments mention image fields', () => {
    const textMsg = user('hello world');
    const sys = piece('system', 'text', { type: 'text', text: 'system prompt' });
    const toolArgMsg = piece('message', 'assistant', {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'tu_1', name: 'draw', input: { type: 'image', width: 1024, height: 1024 } }],
    });
    const toolSchema = piece('tool', 'draw', { name: 'draw', input_schema: { type: 'image', width: 1024, height: 1024 } });
    expect(pieceApproxTokens(textMsg, 'anthropic')).toBe(textMsg.approx_tokens);
    expect(pieceApproxTokens(toolArgMsg, 'anthropic')).toBe(toolArgMsg.approx_tokens);
    expect(pieceApproxTokens(toolSchema, 'anthropic')).toBe(toolSchema.approx_tokens);
    expect(sum([textMsg, sys, toolArgMsg, toolSchema], 'anthropic').approxTokens).toBe(
      (textMsg.approx_tokens ?? 0) + (sys.approx_tokens ?? 0) + (toolArgMsg.approx_tokens ?? 0) + (toolSchema.approx_tokens ?? 0)
    );
  });

  it('adjustMadeOf updates upward too when a compressed large image has pixel tokens above its byte estimate', () => {
    const data = fakePng(2000, 2000, 100);
    const imgJson = {
      role: 'user',
      content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }],
    };
    const msg = user(imgJson.content);
    const call: CallContext = { exchange: 'x-small', vendor: 'anthropic', size: msg.size, pieces: [msg] };
    const made = {
      exchange: 'x-small',
      vendor: 'anthropic',
      bytes: msg.size,
      approx_tokens: msg.approx_tokens!,
      parts: [{ kind: 'message', label: 'user', approx_tokens: msg.approx_tokens!, bytes: msg.size, count: 1 }],
      note: '',
    };
    const expected = Math.round((2000 * 2000) / 750); // 5333
    const adj = adjustMadeOf(made, call);
    expect(adj.parts[0].approx_tokens).toBeGreaterThanOrEqual(expected);
    expect(adj.approx_tokens).toBeGreaterThanOrEqual(expected);
  });

  it('adjustMadeOf still updates individual parts when signed deltas cancel across parts', () => {
    const small = piece('message', 'assistant', {
      role: 'assistant',
      content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: fakePng(2000, 2000, 100) } }],
    });
    const smallFixed = pieceApproxTokens(small, 'anthropic')!;
    const upDelta = smallFixed - small.approx_tokens!; // negative (upward) delta
    const bigBase = user([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: fakePng(100, 100, 14_000) } }]);
    const bigFixed = pieceApproxTokens(bigBase, 'anthropic')!;
    // Give user piece a downward delta that exactly cancels assistant's upward delta.
    const bigRaw = bigFixed + upDelta;
    const big = { ...bigBase, approx_tokens: bigRaw };
    const call: CallContext = { exchange: 'x-bal', vendor: 'anthropic', size: big.size + small.size, pieces: [big, small] };
    const made = {
      exchange: 'x-bal',
      vendor: 'anthropic',
      bytes: big.size + small.size,
      approx_tokens: big.approx_tokens + small.approx_tokens!,
      parts: [
        { kind: 'message', label: 'user', approx_tokens: big.approx_tokens, bytes: big.size, count: 1 },
        { kind: 'message', label: 'assistant', approx_tokens: small.approx_tokens!, bytes: small.size, count: 1 },
      ],
      note: '',
    };
    const adj = adjustMadeOf(made, call);
    expect(adj.approx_tokens).toBe(made.approx_tokens);
    expect(adj.parts.find((p) => p.label === 'assistant')!.approx_tokens).toBe(smallFixed);
    expect(adj.parts.find((p) => p.label === 'user')!.approx_tokens).toBe(big.approx_tokens - upDelta);
  });

  it('ContextTab shows pixel-based estimate for a screenshot message and marks it as an estimate', async () => {
    const data = fakePng(960, 2700, 196_800);
    const call = ctx([
      user([
        { type: 'text', text: 'look at this' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data } },
      ]),
    ]);
    const { load } = loader({ x: call });
    const r = await render(<ContextTab turn="T1" exchange="x" load={load} />);
    await flush();
    await flush();

    const fresh = r.container.querySelector('.ctx-fold.msg-new')!;
    const metaText = fresh.querySelector('.ctx-meta')!.textContent!;
    expect(metaText).toMatch(/\d+ B≈1,9\d\d tok/);
    expect(metaText).not.toMatch(/7[0-9],\d{3}/);

    const sumTok = r.container.querySelector('.ctx-sum .ctx-tok')!;
    expect(sumTok.textContent).toContain('(est.)');
    expect(sumTok.getAttribute('title')).toMatch(/estimated/i);

    // Image block opens with dimensions/estimate summary instead of dumping 196KB of base64.
    expect(fresh.textContent).toContain('711×2000');
    expect(fresh.textContent).not.toContain('AAAA'.repeat(20));
    expect(blocksOf(call.pieces[0].json, 'user')[1]).toMatchObject({ type: 'image', note: '711×2000 · ≈1,896 tok' });
    r.unmount();
  });
});
