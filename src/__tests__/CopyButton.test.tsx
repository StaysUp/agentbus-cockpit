// @vitest-environment jsdom
// The one copy button: the same words when it copied and when it could not,
// wherever it is, with the text to select where the page does not show it.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from '../components/Dialog';
import { CopyButton } from '../components/Icons';
import { click, render, unmountAll } from './helpers';

const says = () => document.querySelector('.copy-says');
const WORDS = 'Could not copy. Select the text and copy it.';
const board = (clipboard: unknown) => vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard }));
const refuses = { writeText: () => Promise.reject(new Error('denied')) };
const press = (el: Element, key: string) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('CopyButton', () => {
  it('copies the given source, says so for a moment, and keeps its own name', async () => {
    const writeText = vi.fn(async () => undefined);
    board({ writeText });
    const md = '**Bold** and `code`\n\n- item';
    const { container: c } = await render(<CopyButton text={md} label="Copy the note" />);
    await click(c.querySelector('button'));
    expect(writeText).toHaveBeenCalledWith(md);
    expect([says()!.textContent, says()!.getAttribute('role')]).toEqual(['Copied', 'status']);
    expect(c.querySelector('button')!.getAttribute('aria-label')).toBe('Copy the note');
    await act(async () => void (await vi.advanceTimersByTimeAsync(1500)));
    expect(says()).toBeNull();
  });

  it.each([['refuses', refuses], ['is not there', undefined]])('when the clipboard %s it says why nothing was copied, and stays', async (_what, clipboard) => {
    board(clipboard);
    const { container: c } = await render(<><CopyButton text="hidden" /><CopyButton text="shown" onScreen /></>);
    const [hidden, shown] = c.querySelectorAll('button');
    await click(hidden);
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    expect([says()!.firstChild!.textContent, says()!.getAttribute('role')]).toEqual([WORDS, 'alert']);
    expect(says()!.querySelector('pre')!.textContent).toBe('hidden');
    expect(document.body.textContent).not.toMatch(/Copied/);
    // Nothing of it is in the row, the table or the code block the button is in.
    expect(c.querySelector('.copy-says')).toBeNull();
    await press(document.body, 'Escape');
    expect(says()).toBeNull();
    // The same words where the text is on screen beside the button.
    await click(shown);
    expect(says()!.textContent).toBe(WORDS);
    await act(async () => void document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(says()).toBeNull();
  });

  it('a copy that works takes the refusal away, and so does another text', async () => {
    board(refuses);
    const { container: c, root } = await render(<CopyButton text="one" />);
    await click(c.querySelector('button'));
    await act(async () => root.render(<CopyButton text="two" />));
    expect(says()).toBeNull();
    await click(c.querySelector('button'));
    expect(says()!.querySelector('pre')!.textContent).toBe('two');
    board({ writeText: async () => undefined });
    await click(c.querySelector('button'));
    expect(says()!.textContent).toBe('Copied');
  });

  it('a click in it is not one on what the button sits in, and Esc closes it alone', async () => {
    board(refuses);
    const [onRow, onClose] = [vi.fn(), vi.fn()];
    await render(<Dialog title="A key" onClose={onClose}><div onClick={onRow}><CopyButton text="x" /></div></Dialog>);
    await click(document.querySelector('button.copy'));
    // In the dialog, so Tab and a screen reader reach it.
    expect(says()!.closest('[aria-modal="true"]')).not.toBeNull();
    await click(says()!.querySelector('pre'));
    expect(says()).not.toBeNull();
    expect(onRow).not.toHaveBeenCalled();
    await press(document.querySelector('button.copy')!, 'Escape');
    expect(says()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await press(document.querySelector('button.copy')!, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('lies over the button, not on the text beside or under it, where that is the text to select', async () => {
    board(refuses);
    const { container: c } = await render(<><CopyButton text="x" onScreen /><CopyButton text="x" /></>);
    const place = async (b: Element) => {
      b.getBoundingClientRect = () => ({ left: 40, top: 300, bottom: 320, right: 60 }) as DOMRect;
      await click(b);
      const { top, bottom } = (says() as HTMLElement).style;
      await press(document.body, 'Escape');
      return { top, bottom };
    };
    const [shown, hidden] = c.querySelectorAll('button');
    expect(await place(shown)).toEqual({ top: '', bottom: `${window.innerHeight - 300 + 4}px` });
    expect(await place(hidden)).toEqual({ top: '324px', bottom: '' });
  });

  it('is the only thing that writes to the clipboard', () => {
    const tsx = import.meta.glob(['../components/*.tsx', '../*.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const users = Object.keys(tsx).filter((f) => /navigator\.clipboard|execCommand/.test(tsx[f]));
    expect(users).toEqual(['../components/Icons.tsx']);
  });
});
