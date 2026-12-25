// @vitest-environment jsdom
// Settings (/settings) is the cockpit's own: one preference, kept in this
// browser. It sends AgentBus nothing.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { SettingsPage } from '../components/SettingsPage';
import { LiveDataSource } from '../data/LiveDataSource';
import { oldAfterDays, oldWord } from '../data/oldSession';
import { click, flush, render, unmountAll } from './helpers';

const DAY = 86_400_000;

beforeEach(() => localStorage.clear());
afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const box = (c: HTMLElement) => c.querySelector('[name="old-after-days"]') as HTMLInputElement;
async function type(c: HTMLElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(c), value);
    box(c).dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const save = (c: HTMLElement) => c.querySelector('.pg-save') as HTMLButtonElement;

describe('Settings', () => {
  it('holds one setting, and a save changes when a session is old', async () => {
    const now = Date.parse('2026-12-25T12:00:00Z');
    const last = new Date(now - 4 * DAY).toISOString();
    const { container: c } = await render(<SettingsPage nav={{}} />);
    expect(c.querySelectorAll('.pg-ctl')).toHaveLength(1);
    expect(box(c).value).toBe('7');
    expect(oldWord(last, now)).toBeNull();
    await type(c, '3');
    expect(oldAfterDays()).toBe(7);
    await click(save(c));
    expect(oldWord(last, now)).toBe('Old: no activity for 4 days');
    expect(save(c).disabled).toBe(true);
    unmountAll();
    expect(box((await render(<SettingsPage nav={{}} />)).container).value).toBe('3');
  });

  it.each(['0', '', '1.5', '1e2', '-3', 'x'])('takes no %j, and Reset puts back what is stored', async (v) => {
    const { container: c } = await render(<SettingsPage nav={{}} />);
    await type(c, v);
    expect(save(c).disabled).toBe(true);
    expect(c.querySelector('.form-error')!.textContent).toBe('A whole number, 1 or more.');
    await click(c.querySelector('.pg-reset'));
    expect(box(c).value).toBe('7');
    expect(c.querySelector('.form-error')).toBeNull();
  });

  it('opens at its address, and sends the service nothing', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      calls.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`);
      return new Response(JSON.stringify({ store: 'st', seq: 1, sessions: [], error: 'not found' }), { status: url.includes('/sessions') ? 200 : 404 });
    });
    window.history.replaceState(null, '', '/settings');
    const { container: c } = await render(<App dataSource={new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' })} />);
    await flush();
    expect(c.querySelector('#page[aria-label="Settings"]')).not.toBeNull();
    await type(c, '3');
    await click(save(c));
    await flush();
    expect(calls.filter((x) => !x.startsWith('GET ') || x.includes('/settings/'))).toEqual([]);
  });
});
