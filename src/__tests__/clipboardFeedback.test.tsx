// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopyButton } from '../components/Icons';
import { click, render, unmountAll } from './helpers';

const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const failed = 'Could not copy to clipboard';

function withClipboard(value: unknown): void {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
  vi.useRealTimers();
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
  else delete (navigator as { clipboard?: unknown }).clipboard;
});

describe('CopyButton', () => {
  it('shows success only after the clipboard write finishes, then resets after 1.5 seconds', async () => {
    let finish!: () => void;
    const writeText = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    withClipboard({ writeText });
    const parent = vi.fn();
    const r = await render(<div onClick={parent}><CopyButton text={'a\n\tb'} /></div>);
    const button = r.container.querySelector('button')!;
    await click(button);
    expect(writeText).toHaveBeenCalledWith('a\n\tb');
    expect(parent).not.toHaveBeenCalled();
    expect(button.title).toBe('Copy to clipboard');
    expect(button.disabled).toBe(true);
    await act(async () => finish());
    expect(button.title).toBe('Copied!');
    expect(button.disabled).toBe(false);
    await act(async () => { vi.advanceTimersByTime(1500); });
    expect(button.title).toBe('Copy to clipboard');
  });

  it('handles a refused write without claiming success, and lets the person retry', async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError')).mockResolvedValueOnce(undefined);
    withClipboard({ writeText });
    const r = await render(<CopyButton text="session-id" />);
    const button = r.container.querySelector('button')!;
    await click(button);
    expect(button.title).toBe(failed);
    expect(button.disabled).toBe(false);
    await click(button);
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(button.title).toBe('Copied!');
  });

  it('reports an unavailable clipboard without claiming success', async () => {
    withClipboard(undefined);
    const r = await render(<CopyButton text="session-id" />);
    const button = r.container.querySelector('button')!;
    await click(button);
    expect(button.title).toBe(failed);
    expect(button.disabled).toBe(false);
  });

  it('handles a synchronous clipboard error', async () => {
    withClipboard({ writeText: () => { throw new Error('clipboard unavailable'); } });
    const r = await render(<CopyButton text="session-id" />);
    const button = r.container.querySelector('button')!;
    await click(button);
    expect(button.title).toBe(failed);
    expect(button.disabled).toBe(false);
  });

  it('ends the previous success timer when another copy starts', async () => {
    let finish!: () => void;
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    withClipboard({ writeText });
    const r = await render(<CopyButton text="session-id" />);
    const button = r.container.querySelector('button')!;
    await click(button);
    await act(async () => { vi.advanceTimersByTime(1000); });
    await click(button);
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(button.disabled).toBe(true);
    await act(async () => finish());
    expect(button.title).toBe('Copied!');
    await act(async () => { vi.advanceTimersByTime(1499); });
    expect(button.title).toBe('Copied!');
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(button.title).toBe('Copy to clipboard');
  });

  it('gives a repeated successful copy its full confirmation time', async () => {
    withClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
    const r = await render(<CopyButton text="session-id" />);
    const button = r.container.querySelector('button')!;
    await click(button);
    await act(async () => { vi.advanceTimersByTime(1000); });
    await click(button);
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(button.title).toBe('Copied!');
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(button.title).toBe('Copy to clipboard');
  });

  it('clears success when the text to copy changes', async () => {
    withClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
    const r = await render(<CopyButton text="old-id" />);
    await click(r.container.querySelector('button'));
    expect(r.container.querySelector('button')!.title).toBe('Copied!');
    await act(async () => { r.root.render(<CopyButton text="new-id" />); });
    expect(r.container.querySelector('button')!.title).toBe('Copy to clipboard');
  });

  it.each(['success', 'failure'])('ignores an old write’s %s while copying replacement text', async (outcome) => {
    let finishOld!: () => void;
    let rejectOld!: (reason: Error) => void;
    let finishNew!: () => void;
    const writeText = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((resolve, reject) => { finishOld = resolve; rejectOld = reject; }))
      .mockImplementationOnce(() => new Promise<void>((resolve) => { finishNew = resolve; }));
    withClipboard({ writeText });
    const r = await render(<CopyButton text="old-id" />);
    await click(r.container.querySelector('button'));
    await act(async () => { r.root.render(<CopyButton text="new-id" />); });
    const button = r.container.querySelector('button')!;
    expect(button.disabled).toBe(false);
    expect(button.title).toBe('Copy to clipboard');
    await click(button);
    expect(writeText.mock.calls).toEqual([['old-id'], ['new-id']]);
    await act(async () => {
      if (outcome === 'success') finishOld();
      else rejectOld(new Error('old write refused'));
    });
    expect(button.disabled).toBe(true);
    expect(button.title).toBe('Copy to clipboard');
    await act(async () => finishNew());
    expect(button.title).toBe('Copied!');
    expect(button.disabled).toBe(false);
  });
});
