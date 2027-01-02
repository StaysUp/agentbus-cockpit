// @vitest-environment jsdom
// The mouse and the hover help over the whole cockpit (0.7.6): one place sets the
// cursors, an agent's line says what its parts are wherever it stands, and every
// dialog's fields follow the one help rule of PRINCIPLES.
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentTip } from '../components/AgentsDialog';
import { NewKeyDialog } from '../components/ApiKeys';
import { AppsPage } from '../components/AppsPage';
import { ConvoColumn } from '../components/ConvoColumn';
import { FeedbackDialog } from '../components/FeedbackDialog';
import { ModelsPage } from '../components/ModelsPage';
import { NewSessionDialog } from '../components/NewSessionDialog';
import { SessionPanel } from '../components/SessionPanel';
import { ApiKeysApi } from '../data/apiKeys';
import { createEmptyUsage } from '../data/turns';
import { RunnerInfo, SavedAgent, SessionDetail } from '../types';
import { click, flush, render, unmountAll } from './helpers';

afterEach(() => {
  unmountAll();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

// Every stylesheet the cockpit loads (main.tsx).
const read = (f: string) => readFileSync(`src/${f}`, 'utf8');
const SHEETS = [...read('main.tsx').matchAll(/import '\.\/styles\/(.+\.css)'/g)].map((m) => m[1]);
const sheet = (f: string) => read(`styles/${f}`).replace(/\/\*[\s\S]*?\*\//g, '');
const cursorRules = (css: string) => [...css.matchAll(/([^{}]+)\{([^{}]*\bcursor:[^{}]*)\}/g)].map((m) => `${m[1].trim()} {${m[2]}}`);

describe('the mouse', () => {
  it('is set in one place', () => {
    expect(SHEETS).toContain('app.css');
    expect(SHEETS.filter((f) => cursorRules(sheet(f)).length > 0)).toEqual(['base.css']);
    expect(cursorRules(sheet('base.css')).length).toBeLessThanOrEqual(6);
  });

  // The cursor over el: its own rule's, else its parent's, as a browser inherits it.
  const over = (el: Element | null): string => {
    if (!el) return 'auto';
    const own = getComputedStyle(el).cursor;
    return own && own !== 'auto' ? own : over(el.parentElement);
  };

  it('is an arrow over text, the hand over what can be pressed, and the text cursor where one types or copies', () => {
    const style = document.createElement('style');
    style.textContent = cursorRules(sheet('base.css')).join('\n');
    document.head.append(style);
    document.body.innerHTML = `
      <p data-is="default">text</p>
      <label><span title="help" data-is="default">Name</span><input type="text" data-is="text"></label>
      <input type="password" data-is="text"><textarea data-is="text"></textarea>
      <textarea class="prompt prompt-box" readonly data-is="text"></textarea><input disabled data-is="default">
      <button><span data-is="pointer">Go</span></button><button disabled><span data-is="default">Go</span></button>
      <a href="/x" data-is="pointer">x</a><details><summary data-is="pointer">x</summary></details>
      <div class="colhead-title c-title-edit" data-is="pointer">A session</div>
      <div class="colhead-title" data-is="default">A session</div>
      <div class="row pick"><span data-is="pointer">a</span><div class="row-more"><span data-is="default">a</span><input data-is="text"></div></div>
      <span class="side-link pick on" data-is="default">Here</span>
      <span role="button" data-is="pointer">!</span>
      <pre><span data-is="text">output</span></pre><div class="prompt"><p data-is="text">a prompt</p></div>
      <div class="tb"><pre data-is="default">in a turn</pre></div>
      <div class="shell"><pre data-is="text">a command's output</pre></div><a href="/x" class="prow pick on" data-is="default">Here</a>
      <div class="tb pick"><b data-is="pointer">Turn 1</b><div class="shell" data-is="default">ls</div></div>`;
    const all = [...document.querySelectorAll('[data-is]')];
    expect(all.map((el) => [el.outerHTML, over(el)])).toEqual(all.map((el) => [el.outerHTML, el.getAttribute('data-is')]));
  });
});

const AGENT = { id: 'a_1', name: 'Claude Code · opus · Subscription', harness: 'claude', access: 'subscription', model: 'opus', mode: 'direct' } as SavedAgent;
const TIP = "Claude Code: the tool that runs it\nopus: its model\nSubscription: reaches the model with the tool's own login, on your plan";

describe("an agent's line", () => {
  it('says what each part is, and a name of its own first', () => {
    expect(agentTip(AGENT)).toBe(TIP);
    expect(agentTip({ ...AGENT, name: 'Builder' })).toBe(`Builder: the agent\n${TIP}`);
    expect(agentTip({ ...AGENT, name: 'Claude Code', model: undefined, access: 'openrouter' })).toBe(
      'Claude Code: the tool that runs it\ndefault model: Claude Code picks it\nOpenRouter key: reaches the model with your OpenRouter key, billed by use'
    );
    expect(agentTip({ id: 'a', name: 'x', harness: 'claude' } as SavedAgent)).not.toContain('undefined');
  });

  it('says it on hover in the header, on each turn, in the session panel and in New session', async () => {
    const turn = { id: 't_1', turnNumber: 1, prompt: 'hi', state: 'completed', agent: 'claude', agentId: 'a_1', events: [], usage: createEmptyUsage() };
    const session = { id: 's', title: 'work', agent: 'claude', agent_id: 'a_1', mode: 'direct', turns: 1, turnsList: [turn], usage: createEmptyUsage() } as unknown as SessionDetail;
    let { container: c } = await render(<ConvoColumn session={session} resumable selectedTurn={null} onSelectTurn={() => {}} agents={[AGENT]} />);
    expect(c.querySelector('#c-head .c-agent')!.getAttribute('title')).toBe(TIP);
    expect(c.querySelector('.tb-agent')!.getAttribute('title')).toBe(TIP);
    ({ container: c } = await render(<SessionPanel session={session} agentName={AGENT.name} agentTip={agentTip(AGENT)} onSelectTurn={() => {}} />));
    expect(c.querySelector('.sess-kvs [title]')!.getAttribute('title')).toBe(TIP);
    ({ container: c } = await render(<NewSessionDialog loadAgents={async () => [{ ...AGENT, name: 'Builder' }]} onStart={async () => {}} onClose={() => {}} />));
    await flush();
    const line = [...c.querySelectorAll('.nd-note')].find((x) => x.textContent === AGENT.name)!;
    expect(line.getAttribute('title')).toBe(TIP);
  });
});

describe('help in the other dialogs', () => {
  // Each control the dialog has: a select, a switch or a choice says itself on
  // hover; an input has a placeholder.
  const check = (n: number) => {
    const box = document.querySelector('[role="dialog"]')!;
    const inputs = [...box.querySelectorAll<HTMLInputElement>('input, textarea')];
    const others = [...box.querySelectorAll('button[role="combobox"], [role="switch"], [role="radio"]')];
    expect(inputs.length + others.length).toBe(n);
    for (const i of inputs) expect(i.placeholder, i.name).toBeTruthy();
    for (const o of others) expect(o.getAttribute('title') ?? o.parentElement!.getAttribute('title'), o.textContent!).toBeTruthy();
    const said = [...box.querySelectorAll('[title]')].map((x) => x.getAttribute('title'));
    expect(new Set(said).size).toBe(said.length);
  };

  it('New session, with machines', async () => {
    const machines = [{ id: 'r1', name: 'mac', machine: 'm1', online: true }, { id: 'r2', name: 'neon', machine: 'm2', online: true }] as unknown as RunnerInfo[];
    await render(<NewSessionDialog loadAgents={async () => [AGENT]} machines={machines} onStart={async () => {}} onClose={() => {}} />);
    await flush();
    check(4);
  });

  it('Feedback', async () => {
    await render(<FeedbackDialog onClose={() => {}} />);
    check(3);
  });

  it('New model key says on its label where the key stays', async () => {
    await render(<ModelsPage api={{ list: async () => [], put: vi.fn(), remove: vi.fn() }} nav={{}} />);
    await flush();
    await click(document.querySelector('.new-model'));
    check(2);
    const key = document.querySelector('[role="dialog"] input')!;
    expect(key.closest('label')!.querySelector('span')!.title).toBe('It stays in AgentBus and is never shown.');
    expect(key.getAttribute('aria-description')).toBe('It stays in AgentBus and is never shown.');
  });

  it('New tool', async () => {
    await render(<AppsPage api={{ listApps: async () => [], getApp: vi.fn(), addApp: vi.fn() } as never} nav={{}} />);
    await flush();
    await click(document.querySelector('.colhead .btn, .page .btn'));
    check(1);
  });

  it('New API key explains a policy on its label, not under the field', async () => {
    const api = { list: async () => [], me: async () => ({ id: 'key_00000000000000aa', name: 'k', policy: {} }) } as unknown as ApiKeysApi;
    await render(<NewKeyDialog api={api} onSent={() => {}} onClose={() => {}} />);
    await flush();
    await act(async () => document.querySelector<HTMLElement>('.key-add-lines')!.click());
    check(2);
    const lines = document.querySelector('[name="lines"]')!;
    const help = lines.closest('label')!.querySelector('span')!.title;
    expect(help).toContain('A policy only takes away');
    expect(lines.getAttribute('aria-description')).toBe(help);
    expect(lines.closest('label')!.textContent).not.toContain('A policy only takes away');
  });
});
