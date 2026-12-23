// @vitest-environment jsdom
// Comments on the diff's lines in the apply panel: written under a line, kept
// per session, and put in the message box together.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ApplyPanel, MERGE_REQUEST, REVIEW_REQUEST, TurnChangesTab } from '../components/Changes';
import { LINE_CHANGED } from '../data/diffComments';
import { ApplyPreview, TurnDiff } from '../types';
import { click, ev, flush, liveReplay, panelOpen, render, rowSession, unmountAll, until, untilPopstate } from './helpers';

afterEach(() => {
  unmountAll();
  delete (window as { matchMedia?: unknown }).matchMedia;
  document.body.replaceChildren();
});

const DIFF = '--- a/a.txt\n+++ b/a.txt\n@@ -4,3 +4,3 @@\n top\n-one\n+two\n end\n';
const previewOf = (session: string, diff = DIFF): ApplyPreview => ({
  session,
  isolated: true,
  unapplied: true,
  turn: 'T1',
  turns: ['T1'],
  count: 1,
  files: [{ path: 'a.txt', change: 'modified', added: 1, removed: 1, diff }],
  conflicts: [],
});

const button = (c: ParentNode, text: string) => Array.from(c.querySelectorAll('button')).find((b) => b.textContent === text);
const numbers = (c: ParentNode) => Array.from(c.querySelectorAll<HTMLButtonElement>('button.dl-n'));
const number = (c: ParentNode, label: string) => c.querySelector<HTMLButtonElement>(`button.dl-n[aria-label="Comment on ${label}"]`)!;
const boxes = (c: ParentNode) => Array.from(c.querySelectorAll<HTMLTextAreaElement>('.ch-note textarea'));
const foot = (c: ParentNode) => c.querySelector('.ap-comments');

async function type(el: HTMLTextAreaElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function key(el: Element, k: string) {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  await act(async () => {
    el.dispatchEvent(e);
  });
  return e;
}

async function panel(p = previewOf('c1')) {
  const comments = { onChange: vi.fn(), onAdd: vi.fn() };
  const r = await render(<ApplyPanel preview={p} apply={vi.fn()} comments={comments} />);
  const show = async (next: ApplyPreview) => {
    await act(async () => r.root.render(<ApplyPanel preview={next} apply={vi.fn()} comments={comments} />));
  };
  return { c: r.container, comments, show };
}

describe('Commenting on a line', () => {
  it('each line has its number, the old file\'s on a removed line, and its text stays the diff\'s own', async () => {
    const { c } = await panel();
    expect(numbers(c).map((b) => [b.dataset.n, b.getAttribute('aria-label')])).toEqual([
      ['4', 'Comment on line 4'],
      ['5', 'Comment on removed line 5'],
      ['5', 'Comment on added line 5'],
      ['6', 'Comment on line 6'],
    ]);
    expect(Array.from(c.querySelectorAll('.dl')).map((l) => l.textContent)).toEqual(DIFF.trimEnd().split('\n'));
  });

  it('a number opens a focused box right under its line; pressed again it goes back to the same box', async () => {
    const { c } = await panel();
    await click(number(c, 'added line 5'));
    const [box] = boxes(c);
    expect(document.activeElement).toBe(box);
    expect(box.closest('.ch-note')!.previousElementSibling!.textContent).toBe('+two');
    box.blur();
    await click(number(c, 'added line 5'));
    expect(boxes(c)).toHaveLength(1);
    expect(document.activeElement).toBe(box);
  });

  it('counts written comments on the file and in the foot; an empty box is not one', async () => {
    const { c } = await panel();
    await click(number(c, 'added line 5'));
    expect(foot(c)).toBeNull();
    await type(boxes(c)[0], '  \n');
    expect(foot(c)).toBeNull();
    expect(c.querySelector('.ch-comments')).toBeNull();
    await type(boxes(c)[0], 'why two?');
    expect(foot(c)!.querySelector('span')!.textContent).toBe('1 comment');
    expect(c.querySelector('summary .ch-comments')!.textContent).toBe('1 comment');
    await click(number(c, 'removed line 5'));
    await type(boxes(c)[0], 'keep it');
    expect(foot(c)!.querySelector('span')!.textContent).toBe('2 comments');
    expect(c.querySelector('summary .ch-comments')!.textContent).toBe('2 comments');
  });

  it('the foot is between the list and the action bar, and Apply stays the only orange button', async () => {
    const { c } = await panel();
    await click(number(c, 'line 4'));
    await type(boxes(c)[0], 'x');
    expect(foot(c)!.previousElementSibling!.id).toBe('d-body');
    expect(foot(c)!.nextElementSibling!.className).toBe('ap-actions');
    expect(button(foot(c)!, 'Add to message')!.className).toContain('btn-secondary');
    expect(Array.from(c.querySelectorAll('.btn-accent')).map((b) => b.textContent)).toEqual(['Apply']);
  });

  it('Remove takes the comment away and gives the focus back to its line', async () => {
    const { c } = await panel();
    await click(number(c, 'added line 5'));
    await type(boxes(c)[0], 'x');
    await click(button(c, 'Remove'));
    expect(boxes(c)).toHaveLength(0);
    expect(foot(c)).toBeNull();
    expect(document.activeElement).toBe(number(c, 'added line 5'));
  });

  it('Add to message hands over the written comments and empties the panel', async () => {
    const { c, comments } = await panel();
    await click(number(c, 'added line 5'));
    await type(boxes(c)[0], 'why two?');
    await click(number(c, 'line 4'));
    await click(button(c, 'Add to message'));
    expect(comments.onAdd.mock.calls).toEqual([['1. a.txt:5 (new, added line)\n```diff\n top\n-one\n+two\n```\nwhy two?']]);
    expect(boxes(c)).toHaveLength(0);
    expect(comments.onChange).toHaveBeenLastCalledWith([]);
  });

  it('a diff whose lines have no number, and a panel that takes no comments, have no buttons', async () => {
    const a = await panel(previewOf('c1', '@@ what @@\n-one\n+two\n'));
    expect(numbers(a.c)).toHaveLength(0);
    expect(a.c.querySelector('.dl-n')).toBeNull();
    const b = await render(<ApplyPanel preview={previewOf('c1')} apply={vi.fn()} />);
    expect(b.container.querySelector('.dl-n')).toBeNull();
  });

  it('a turn\'s own Changes tab has no comment buttons', async () => {
    const d = { turn: 'T1', session: 'c1', state: 'completed', files: { isolated: true, count: 1 } } as TurnDiff;
    const r = await render(
      <TurnChangesTab
        turnId="T1"
        loadDiff={async () => d}
        loadChanges={async () => ({ count: 1, changes: [{ path: 'a.txt', change: 'modified', size: 4, diff: DIFF }], next_before: null })}
      />
    );
    await flush();
    expect(r.container.querySelectorAll('.dl').length).toBeGreaterThan(0);
    expect(r.container.querySelector('.ch-diff button, .dl-n')).toBeNull();
  });
});

describe('The keyboard', () => {
  it('a diff is one tab stop; Up and Down move between its numbers and stop at the ends', async () => {
    const { c } = await panel();
    const stops = () => numbers(c).map((b) => b.tabIndex);
    expect(stops()).toEqual([0, -1, -1, -1]);
    await act(async () => numbers(c)[0].focus());
    expect((await key(document.activeElement!, 'ArrowDown')).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(numbers(c)[1]);
    expect(stops()).toEqual([-1, 0, -1, -1]);
    await key(document.activeElement!, 'ArrowUp');
    await key(document.activeElement!, 'ArrowUp');
    expect(document.activeElement).toBe(numbers(c)[0]);
    await act(async () => numbers(c)[3].focus());
    await key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(numbers(c)[3]);
  });

  it('Enter and Space are the browser\'s own on a button: nothing here takes them', async () => {
    const { c } = await panel();
    for (const k of ['Enter', ' ']) expect((await key(numbers(c)[0], k)).defaultPrevented).toBe(false);
    expect(numbers(c)[0].type).toBe('button');
  });

  it('in the box, Enter and the arrows are the box\'s own, and Escape goes back to the line', async () => {
    const { c } = await panel();
    await click(number(c, 'added line 5'));
    const [box] = boxes(c);
    for (const k of ['Enter', 'ArrowUp', 'ArrowDown']) expect((await key(box, k)).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(box);
    await key(box, 'Escape');
    expect(document.activeElement).toBe(number(c, 'added line 5'));
    expect(boxes(c)).toHaveLength(1);
  });
});

describe('A line that changed since', () => {
  it('its comment moves above the files with its text and the focus, and can be edited and removed', async () => {
    const { c, show, comments } = await panel();
    await click(number(c, 'added line 5'));
    await type(boxes(c)[0], 'why two?');
    await show(previewOf('c1', DIFF.replace('+two', '+three')));
    const moved = c.querySelector('.ch-moved')!;
    expect(moved.firstElementChild!.textContent).toBe('Lines that changed since');
    expect(moved.querySelector('code')!.textContent).toBe('a.txt:5 (new, added line)');
    expect(moved.querySelector('.dl.add')!.textContent).toBe('+two');
    expect(moved.nextElementSibling!.className).toBe('ch-files');
    expect(boxes(c)).toHaveLength(1);
    expect(boxes(moved)[0].value).toBe('why two?');
    expect(document.activeElement).toBe(boxes(moved)[0]);
    expect(c.querySelector('summary .ch-comments')).toBeNull();
    await type(boxes(moved)[0], 'why?');
    await click(button(c, 'Add to message'));
    expect(comments.onAdd.mock.calls[0][0]).toBe(`1. a.txt:5 (new, added line)\n${LINE_CHANGED}\n\`\`\`diff\n top\n-one\n+two\n\`\`\`\nwhy?`);
    expect(c.querySelector('.ch-moved')).toBeNull();
  });

  it('keeps the caret where it was in the note, on the way to the list and back into a folded file', async () => {
    const more = (p: ApplyPreview): ApplyPreview => ({
      ...p,
      count: 4,
      files: [...p.files, ...['b', 'c', 'd'].map((path) => ({ path, change: 'added' as const, added: 0, removed: 0 }))],
    });
    const { c, show } = await panel(more(previewOf('c1')));
    const file = c.querySelector('details')!;
    file.open = true;
    await click(number(c, 'added line 5'));
    await type(boxes(c)[0], 'why two?');
    boxes(c)[0].setSelectionRange(2, 5);
    await show(more(previewOf('c1', DIFF.replace('+two', '+three'))));
    const caret = () => {
      const el = document.activeElement as HTMLTextAreaElement;
      return [!!el.closest('.ch-moved'), el.selectionStart, el.selectionEnd];
    };
    expect(caret()).toEqual([true, 2, 5]);
    boxes(c)[0].setSelectionRange(3, 3);
    file.open = false;
    await show(more(previewOf('c1')));
    expect(caret()).toEqual([false, 3, 3]);
    expect(file.open).toBe(true);
  });

  it('a file open on the screen does not fold when a fourth file comes', async () => {
    const { c, show } = await panel();
    const p = previewOf('c1');
    await show({ ...p, count: 4, files: [...p.files, ...['b', 'c', 'd'].map((path) => ({ path, change: 'added' as const }))] });
    expect(Array.from(c.querySelectorAll('details')).map((d) => d.open)).toEqual([true, false, false, false]);
  });

  it('Escape in one goes to its Remove; Remove goes to the next, then the one before, then the file, then the panel', async () => {
    const { c, show } = await panel();
    for (const l of ['removed line 5', 'added line 5', 'line 6']) {
      await click(number(c, l));
      await type(document.activeElement as HTMLTextAreaElement, l);
    }
    await show(previewOf('c1', '@@ -1 +1 @@\n-x\n+y\n'));
    const moved = () => boxes(c.querySelector('.ch-moved') ?? document.createElement('div'));
    const remove = (box: Element) => click(box.parentElement!.querySelector('button'));
    const [first, second, third] = moved();
    await act(async () => second.focus());
    await key(second, 'Escape');
    expect(document.activeElement).toBe(second.parentElement!.querySelector('button'));
    await remove(second);
    expect(document.activeElement).toBe(third);
    await remove(third);
    expect(document.activeElement).toBe(first);
    await remove(first);
    expect(document.activeElement).toBe(c.querySelector('summary'));

    await click(number(c, 'added line 1'));
    await show({ session: 'c1', isolated: true, unapplied: false, count: 0, files: [], conflicts: [] });
    await remove(moved()[0]);
    expect(document.activeElement).toBe(c.querySelector('#right'));
  });

  it('goes back under its line when the line is back, and stays when nothing is left to apply', async () => {
    const { c, show } = await panel();
    await click(number(c, 'added line 5'));
    await type(boxes(c)[0], 'x');
    await show({ session: 'c1', isolated: true, unapplied: false, count: 0, files: [], conflicts: [] });
    expect(boxes(c.querySelector('.ch-moved')!)).toHaveLength(1);
    expect(foot(c)!.textContent).toContain('1 comment');
    await show(previewOf('c1'));
    expect(c.querySelector('.ch-moved')).toBeNull();
    expect(boxes(c.querySelector('.ch-files')!)).toHaveLength(1);
    await click(button(c, 'Remove'));
    expect(foot(c)).toBeNull();
  });
});

describe('In the app', () => {
  const started = (session: string, seq: number) => [
    ev({ seq, session, kind: 'session.registered', agent: 'claude', folder: '/w' }),
    ev({ seq: seq + 1, session, kind: 'turn.started', turn: `T-${session}`, exchange: `x-${session}`, text: `edit in ${session}` }),
    ev({ seq: seq + 2, session, kind: 'turn.completed', turn: `T-${session}`, exchange: `x-${session}`, outcome: 'finished' }),
  ];
  const input = (c: ParentNode) => c.querySelector<HTMLTextAreaElement>('#c-reply #input')!;
  const right = (c: ParentNode) => c.querySelector('#right.apply-panel')!;

  const none = (id: string): ApplyPreview => ({ session: id, isolated: true, unapplied: false, count: 0, files: [], conflicts: [] });
  async function app({ row = { resumable: true }, preview = previewOf }: { row?: object; preview?: typeof previewOf } = {}) {
    let read = (id: string) => preview(id);
    const sendMessage = vi.fn(async (id: string) => ({ session: id, turn: 'T2', state: 'working' as const }));
    const lr = liveReplay([...started('c2', 1), ...started('c1', 4)], {
      sendMessage,
      applyWorkspace: vi.fn(),
      getWorkspaceChanges: async (ws: string) => read(ws.slice(3)),
      listAgents: async () => [{ id: 'ag_cx', name: 'Codex', harness: 'codex', access: 'subscription' as const }],
    });
    const full = <T extends { id: string }>(list: T[]) => list.map((s) => ({ ...s, workspace: `ws_${s.id}`, sandbox: true, ...row }));
    const { container: c } = await render(
      <App
        dataSource={{
          ...lr.source,
          getSessions: async () => full(await lr.source.getSessions!()),
          subscribe: (cb, snap, st) => lr.source.subscribe!(cb, (sessions, x) => snap?.(full(sessions), x), st),
        }}
      />
    );
    const shown = () => c.querySelector<HTMLElement>('#convo')?.dataset.session;
    const select = async (id: string) => {
      await until(() => Array.from(c.querySelectorAll('[data-session]')).some((r) => rowSession(r) === id), `the row of ${id}`);
      const row = Array.from(c.querySelectorAll('#sessions [data-session]')).find((r) => rowSession(r) === id)!;
      await click(row.matches('button') ? row : row.querySelector('button'));
      await until(() => shown() === id && !!c.querySelector('.apply-bar .ab-review'), `${id} on screen`);
    };
    const openPanel = async () => {
      if (!right(c)) await click(c.querySelector('.apply-bar .ab-review'));
      await until(() => !!right(c)?.querySelector('.dl'), 'the diff');
    };
    await select('c1');
    await openPanel();
    const change = async (next: (id: string) => ApplyPreview) => {
      read = next;
      await act(async () => lr.push(ev({ seq: 20, session: 'c1', kind: 'turn.changed', turn: 'T-c1' })));
      await flush();
    };
    return { c, select, openPanel, change, sendMessage };
  }

  it('Add to message puts the comments after the draft, says so, and stops saying it once sent', async () => {
    const { c, sendMessage } = await app();
    await type(input(c), 'Please fix:');
    await click(number(right(c), 'added line 5'));
    await type(boxes(c)[0], 'why two?');
    await click(button(right(c), 'Add to message'));
    const want = 'Please fix:\n\n1. a.txt:5 (new, added line)\n```diff\n top\n-one\n+two\n```\nwhy two?';
    expect(input(c).value).toBe(want);
    expect(document.activeElement).toBe(input(c));
    expect(foot(c)!.querySelector('[role="status"]')!.textContent).toBe('Added to your message. Press Send.');
    expect(button(right(c), 'Add to message')).toBeUndefined();
    expect(boxes(c)).toHaveLength(0);
    expect(sendMessage).not.toHaveBeenCalled();
    await act(async () => {
      c.querySelector('#c-reply form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(sendMessage.mock.calls[0])).toContain('why two?');
    expect(foot(c)).toBeNull();
  });

  it('goes above a "!" draft, which then is not run as a command', async () => {
    const { c } = await app();
    await type(input(c), '!npm test');
    await click(number(right(c), 'line 4'));
    await type(boxes(c)[0], 'x');
    await click(button(right(c), 'Add to message'));
    expect(input(c).value.startsWith('1. a.txt:4 (context, old 4 / new 4)')).toBe(true);
    expect(input(c).value.endsWith('\n\n!npm test')).toBe(true);
  });

  it('a turn.changed that changes the line moves its comment to the list', async () => {
    const { c, change } = await app();
    await click(number(right(c), 'added line 5'));
    await type(boxes(c)[0], 'why two?');
    await change((id) => previewOf(id, DIFF.replace('+two', '+three')));
    await until(() => !!c.querySelector('.ch-moved'), 'the list of changed lines');
    expect(boxes(c.querySelector('.ch-moved')!)[0].value).toBe('why two?');
  });

  it('each session keeps its own comments through a switch and a closed panel', async () => {
    const { c, select, openPanel } = await app();
    await click(number(right(c), 'added line 5'));
    await type(boxes(c)[0], 'for c1');
    await click(number(right(c), 'line 4'));
    await select('c2');
    await openPanel();
    expect(boxes(c)).toHaveLength(0);
    expect(foot(c)).toBeNull();
    await click(number(right(c), 'line 6'));
    await type(boxes(c)[0], 'for c2');
    await select('c1');
    await openPanel();
    // The box left empty is not kept.
    expect(boxes(c).map((b) => b.value)).toEqual(['for c1']);
    // Opening the panel does not take the focus into a kept box.
    expect(document.activeElement).not.toBe(boxes(c)[0]);
    await select('c2');
    await openPanel();
    expect(boxes(c).map((b) => b.value)).toEqual(['for c2']);
  });

  it('Review, then Merge, keep the comments already in the message, and are one request in it', async () => {
    const markers = (id: string) => ({ ...previewOf(id), conflicts: [{ path: 'a.txt', why: 'still holds conflict markers', markers: true }] });
    const { c, change } = await app();
    await click(number(right(c), 'added line 5'));
    await type(boxes(c)[0], 'why two?');
    await click(button(right(c), 'Add to message'));
    const comments = input(c).value;
    await until(() => !!button(right(c), 'Review'), 'Review');
    await click(button(right(c), 'Review'));
    expect(input(c).value.startsWith(`${comments}\n\nPlease ask Codex`)).toBe(true);
    const reviewed = input(c).value;
    await click(button(right(c), 'Review'));
    expect(input(c).value).toBe(reviewed);
    // They are still in the message, so the panel still says so.
    expect(foot(c)!.textContent).toBe('Added to your message. Press Send.');
    await change(markers);
    await until(() => !!button(right(c), 'Merge'), 'Merge');
    await click(button(right(c), 'Merge'));
    expect(input(c).value).toBe(`${comments}\n\n${MERGE_REQUEST}`);
    expect(input(c).value).not.toContain(REVIEW_REQUEST);
    // Emptied by hand: nothing is added any more.
    await type(input(c), '');
    expect(foot(c)).toBeNull();
  });

  it('comments can be reached after nothing is left to apply and the panel was closed', async () => {
    const { c, change } = await app();
    await click(number(right(c), 'added line 5'));
    await type(boxes(c)[0], 'why two?');
    await change(none);
    await click(c.querySelector('.p-close'));
    expect(right(c)).toBeNull();
    const line = c.querySelector('#c-reply .apply-bar')!;
    expect(line.querySelector('.ab-text')!.textContent).toBe('1 comment not sent');
    await click(line.querySelector('.ab-review'));
    await until(() => !!right(c)?.querySelector('.ch-moved'), 'the comments');
    expect(boxes(right(c)).map((b) => b.value)).toEqual(['why two?']);
    await click(button(right(c), 'Add to message'));
    expect(input(c).value).toContain('why two?');
    expect(c.querySelector('#c-reply .apply-bar')).toBeNull();
  });

  it('a session that takes no message takes no comment; one that can go on or is running does', async () => {
    const stopped = await app({ row: { resumable: false } });
    expect(input(stopped.c).disabled).toBe(true);
    expect(stopped.c.querySelector('.dl-n')).toBeNull();
    for (const row of [{ resumable: true }, { resumable: false, open: true }]) {
      const { c } = await app({ row });
      expect(input(c).disabled).toBe(false);
      expect(numbers(right(c))).toHaveLength(4);
    }
  });

  it('where the panel covers the message box, Add to message closes it; beside it, the panel stays', async () => {
    const wide = (px: number) =>
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: (query: string) => ({
          matches: px <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? 0),
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }),
      });
    for (const [px, open] of [[1400, true], [1000, false], [390, false]] as const) {
      window.history.replaceState(null, '', '/');
      wide(px);
      const { c } = await app();
      await click(number(right(c), 'added line 5'));
      await type(boxes(c)[0], 'why two?');
      const add = () => click(button(right(c), 'Add to message'));
      if (px === 390) await untilPopstate(add, 'the popstate of the closed panel');
      else await add();
      expect([px, panelOpen(c)]).toEqual([px, open]);
      if (px === 390) expect(c.querySelector<HTMLElement>('#app')!.dataset.column).toBe('convo');
      expect(input(c).value).toContain('why two?');
      unmountAll();
      document.body.replaceChildren();
    }
  });

  it('Escape in a box leaves the box and not the panel', async () => {
    const { c } = await app();
    await click(number(right(c), 'line 4'));
    const [box] = boxes(c);
    await key(box, 'Escape');
    expect(document.activeElement).not.toBe(box);
    expect(panelOpen(c)).toBe(true);
    expect(right(c)).not.toBeNull();
  });
});
