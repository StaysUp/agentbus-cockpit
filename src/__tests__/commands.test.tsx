// @vitest-environment jsdom
// Commands, turns of the shell agent (run_command, or a "!" line): each in its
// session's chat, and in Waiting on of the session that asked.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_ENDED, CommandLine, OUTPUT_KEPT } from '../components/CommandLine';
import { ConvoColumn } from '../components/ConvoColumn';
import { commandEnd, CommandView, shortLine } from '../data/commands';
import { runningAsks, workTree } from '../data/tree';
import { ApiTurn } from '../data/jobs';
import { createEmptyUsage } from '../data/turns';
import { SessionDetail } from '../types';
import { click, render, unmountAll } from './helpers';

// The test's own clock: "2m 5s ago" stays 2m 5s however long the run takes.
const now = Date.UTC(2026, 11, 1, 12, 0, 0);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
});
const ago = (s: number) => new Date(now - s * 1000).toISOString();
const cmd = (id: string, f: Partial<CommandView> = {}): CommandView => ({
  id,
  line: 'make gate',
  state: 'working',
  created: ago(125),
  ...f,
});
const LONG = 'npx vitest run --no-file-parallelism && npx tsc --noEmit && npm run build && ./scripts/check-everything-twice.sh';

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a command in the chat', () => {
  it('while it runs: the line shortened (whole on hover), how long it has run, and Stop', async () => {
    const onStop = vi.fn(async () => 'stopping' as const);
    const r = await render(<CommandLine c={cmd('c_1', { line: LONG })} onStop={onStop} />);
    const line = r.container.querySelector('.sh-line')!;
    expect(line.getAttribute('title')).toBe(LONG);
    expect(line.textContent).toBe(`$ ${shortLine(LONG)}`);
    expect(line.textContent!.endsWith('…')).toBe(true);
    expect(r.container.querySelector('.cmd-time')!.textContent).toMatch(/^2m 5s$/);
    expect(r.container.querySelector('.spin')).not.toBeNull();
    await click(r.container.querySelector('.cmd-stop'));
    expect(onStop).toHaveBeenCalledWith('c_1');
    expect(r.container.querySelector('.cmd-stop')!.textContent).toBe('Stopping…');
  });

  it('a Stop after it ended says so', async () => {
    const r = await render(<CommandLine c={cmd('c_1')} onStop={async () => 'not-running'} />);
    await click(r.container.querySelector('.cmd-stop'));
    expect(r.container.textContent).toContain(COMMAND_ENDED);
  });

  it('once it ended: its exit code and how long it ran, and the end of its output folded', async () => {
    const out = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n');
    const r = await render(
      <CommandLine c={cmd('c_1', { state: 'failed', exit_code: 2, output: out, output_bytes: 90_000, duration_ms: 242_000 })} onStop={async () => 'stopping'} />
    );
    expect(r.container.querySelector('.sh-exit')!.textContent).toBe('✕ exit 2');
    expect(r.container.querySelector('.sh-meta')!.textContent).toBe('ran 4m 2s');
    expect(r.container.querySelector('.cmd-stop')).toBeNull();
    expect(r.container.querySelector('.sh-out')).toBeNull();
    const fold = r.container.querySelector('.sh-fold')!;
    expect(fold.textContent).toBe('Show the end of its output (12 lines)');
    await click(fold);
    expect(r.container.querySelector('.sh-out')!.textContent).toBe(out);
    expect(r.container.querySelector('.sh-note')!.textContent).toBe(OUTPUT_KEPT(90_000));
  });

  it('says its output was cut only when it wrote more than the 16 KiB the API keeps', async () => {
    const note = async (output: string, output_bytes: number) => {
      const r = await render(<CommandLine c={cmd('c_1', { state: 'completed', exit_code: 0, output, output_bytes })} />);
      await click(r.container.querySelector('.sh-fold'));
      return r.container.querySelector('.sh-note')?.textContent;
    };
    // A check mark is one character and three bytes.
    const passed = '✓ 12 tests passed\n';
    expect(await note(passed, new TextEncoder().encode(passed).length)).toBeUndefined();
    // "café" in Latin-1: the runner counts the é, and leaves it out of the text.
    expect(await note('caf\n', 5)).toBeUndefined();
    const full = 'x'.repeat(16 * 1024);
    expect(await note(full, full.length)).toBeUndefined();
    expect(await note(full, full.length + 1)).toBe(OUTPUT_KEPT(full.length + 1));
  });

  it('says how it ended in plain words', () => {
    expect(commandEnd(cmd('c', { state: 'completed', exit_code: 0 }))).toBe('exit 0');
    expect(commandEnd(cmd('c', { state: 'failed', exit_code: 2 }))).toBe('exit 2');
    expect(commandEnd(cmd('c', { state: 'failed' }))).toBe('failed');
    expect(commandEnd(cmd('c', { state: 'canceled' }))).toBe('canceled');
  });

});

describe('Waiting on: what a session waits for, above the message box', () => {
  const session = { id: 's1', title: 'S', agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage() } as unknown as SessionDetail;
  const agents = [{ id: 'codex', name: 'Codex', harness: 'codex', access: 'subscription' }] as never[];
  // s1 asked b1 (an agent) and sh1 (a command), both at work.
  const sessions = [
    { id: 's1', title: 'S' },
    { id: 'b1', title: 'Build the export button', agent: 'codex', origin: { kind: 'asked', session: 's1', turn: 'T1' } },
    { id: 'sh1', title: LONG, agent: 'shell', first_agent: 'shell', origin: { kind: 'asked', session: 's1', turn: 'T1' } },
  ] as never[];
  const turns = [
    { id: 't_b1', session: 'b1', agent: 'codex', folder: '/f', state: 'working', started: ago(65) },
    { id: 't_sh1', session: 'sh1', agent: 'shell', folder: '/f', state: 'working', started: ago(30) },
  ] as never as ApiTurn[];
  const waitsOf = (ids: string[]) => runningAsks(workTree(sessions, (id) => turns.filter((t) => t.session === id)), 's1').filter((n) => ids.includes(n.id));
  const rows = (c: HTMLElement) => [...c.querySelectorAll('#c-reply .waiting-on .wait-row')];
  const shown = (c: HTMLElement) => rows(c).map((r) => r.getAttribute('data-session'));

  it('an asked session and an asked command both show, each one line with how long and Stop', async () => {
    const stopAsked = vi.fn(async (_t: string) => 'stopping' as const);
    const r = await render(
      <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} agents={agents} waits={waitsOf(['b1', 'sh1'])} onStopAsked={stopAsked} />
    );
    // The list is above the input, not in the chat.
    expect(r.container.querySelector('#c-msgs .wait-row')).toBeNull();
    expect(r.container.querySelector('#c-reply .waiting-on .sub-h')!.textContent).toBe('Waiting on');
    expect(shown(r.container)).toEqual(['b1', 'sh1']);
    const [a, c] = rows(r.container);
    expect(a.querySelector('.wait-title')!.textContent).toBe('Build the export button');
    expect(a.querySelector('.wait-time')!.textContent).toMatch(/^1m \ds$/);
    // No vendor on the row.
    expect(a.textContent).not.toContain('Codex');
    // Titled by its command line, cut short; the whole line is on hover.
    expect(c.querySelector('.wait-title')!.getAttribute('title')).toBe(LONG);
    expect(c.querySelector('.wait-state')!.textContent).toBe('working');
    expect(c.querySelector('.wait-time')!.textContent).toMatch(/^(29|3\d)s$/);
    await click(a.querySelector('.wait-stop'));
    expect(stopAsked).toHaveBeenCalledWith('t_b1');
    expect(a.querySelector('.wait-stop')!.textContent).toBe('Stopping…');
    await click(c.querySelector('.wait-stop'));
    expect(stopAsked).toHaveBeenLastCalledWith('t_sh1');
  });

  it('a finished one leaves the list, and the list goes with its last row', async () => {
    const view = (ids: string[]) => <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} agents={agents} waits={waitsOf(ids)} />;
    const r = await render(view(['b1', 'sh1']));
    expect(shown(r.container)).toEqual(['b1', 'sh1']);
    await act(async () => r.root.render(view(['b1'])));
    expect(shown(r.container)).toEqual(['b1']);
    await act(async () => r.root.render(view([])));
    expect(r.container.querySelector('.waiting-on')).toBeNull();
  });
});

describe('shortLine', () => {
  it('keeps single-line commands and truncates long lines with an ellipsis', () => {
    expect(shortLine('npm test')).toBe('npm test');
    expect(shortLine('a'.repeat(80), 72)).toBe(`${'a'.repeat(71)}…`);
    expect(shortLine('echo one\necho two')).toBe('echo one …');
  });

  it('skips leading blank lines and returns empty for whitespace-only input', () => {
    expect(shortLine('\nnpm test')).toBe('npm test');
    expect(shortLine('   \n  \n  npm test\necho ok')).toBe('npm test …');
    expect(shortLine('   \n  ')).toBe('');
  });

  it('drops trailing blank lines and strips CR from CRLF line endings', () => {
    expect(shortLine('npm test\n')).toBe('npm test');
    expect(shortLine('npm test\r\n\r\n')).toBe('npm test');
    expect(shortLine('echo hi\r\necho bye')).toBe('echo hi …');
  });

  it('respects max when appending the continuation marker on multiline commands', () => {
    expect(shortLine(`${'a'.repeat(72)}\necho hi`, 72)).toBe(`${'a'.repeat(71)}…`);
    expect(shortLine(`${'a'.repeat(71)}\necho hi`, 72)).toBe(`${'a'.repeat(71)}…`);
    expect(shortLine(`${'a'.repeat(70)}\necho hi`, 72)).toBe(`${'a'.repeat(70)} …`);
  });

  it('skips leading comment lines to match programOf, falling back for comment-only input', () => {
    expect(shortLine('# build it\nnpm test')).toBe('npm test');
    expect(shortLine('# build it\nnpm test\necho ok')).toBe('npm test …');
    expect(shortLine('#!/bin/sh\n\n  # what changed\n  npm test\r\n')).toBe('npm test');
    expect(shortLine('npm test # inline comment\nmake gate')).toBe('npm test # inline comment …');
    expect(shortLine('"#tool" --x')).toBe('"#tool" --x');
    expect(shortLine('# only a comment')).toBe('# only a comment');
    expect(shortLine('\n  # only a comment\n# second')).toBe('# only a comment …');
  });
});
