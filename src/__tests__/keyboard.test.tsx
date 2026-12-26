// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { CallPanel } from '../components/CallPanel';
import { RightPanel } from '../components/RightPanel';
import { SessionPanel } from '../components/SessionPanel';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { callGroups } from '../data/turns';
import { click, ev, jsonl, openSession, render, useSelection } from './helpers';

// What opens a card or a row is a real button: Tab reaches it, Enter and Space
// press it, and it has a name. jsdom does not move focus on Tab, so these check
// the button itself; pressing it must do what the row's click does, once.

function toolSession() {
  return [
    ev({ kind: 'turn.started', session: 'k1', exchange: 'x1', text: 'run two tools' }),
    ev({ kind: 'model.requested', session: 'k1', exchange: 'x1', model: 'm' }),
    ev({ kind: 'model.responded', session: 'k1', exchange: 'x1', status: 200, stop_reason: 'tool_use' }),
    ev({ kind: 'tool.requested', session: 'k1', exchange: 'x1', tool_id: 'tA', tool_name: 'Alpha', tool_input: { command: 'a' } }),
    ev({ kind: 'tool.requested', session: 'k1', exchange: 'x1', tool_id: 'tB', tool_name: 'Beta', tool_input: { command: 'b' } }),
    ev({ kind: 'tool.completed', session: 'k1', exchange: 'x2', tool_id: 'tA', tool_output: 'ok' }),
    ev({ kind: 'tool.completed', session: 'k1', exchange: 'x2', tool_id: 'tB', tool_output: 'ok' }),
    ev({ kind: 'turn.started', session: 'k1', exchange: 'x3', text: 'second' }),
  ];
}

async function session() {
  return (await openSession(new ReplayDataSource(jsonl(toolSession())), 'k1'))!;
}

// A control a keyboard can use: a button in the tab order, with a name.
function expectKeyboardButton(el: Element | null | undefined): HTMLButtonElement {
  expect(el, 'a button').toBeInstanceOf(HTMLButtonElement);
  const b = el as HTMLButtonElement;
  expect(b.tabIndex).toBe(0);
  expect(b.disabled).toBe(false);
  expect((b.getAttribute('aria-label') ?? b.textContent ?? '').trim()).not.toBe('');
  return b;
}

async function turnPanel(tabLabel: string) {
  const turn = (await session()).turnsList[0];
  const Harness = () => {
    const [sel, setSel] = useSelection(null);
    return <RightPanel turn={turn} totalTurns={2} selection={sel} onSelectEvent={setSel} />;
  };
  const r = await render(<Harness />);
  await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent!.startsWith(tabLabel)));
  return r;
}

describe('keyboard', () => {
  it('a tool card header is a button that opens and closes the card', async () => {
    const r = await turnPanel('Tools');
    const head = expectKeyboardButton(r.container.querySelector('#d-body .tcard-h'));
    expect(head.getAttribute('aria-expanded')).toBe('false');
    // Its name keeps the parts apart: the tool, what it ran on, and the result.
    const name = head.getAttribute('aria-label')!;
    expect(name.startsWith(`${head.querySelector('.k')!.textContent} `)).toBe(true);
    expect(name).toContain(` ${head.querySelector('.t')!.textContent} `);
    expect(name.endsWith(` ${head.querySelector('.d')!.textContent}`)).toBe(true);
    await click(head);
    expect(r.container.querySelectorAll('#d-body .tcard-open')).toHaveLength(1);
    expect(r.container.querySelector('#d-body .tcard-h')!.getAttribute('aria-expanded')).toBe('true');
    await click(r.container.querySelector('#d-body .tcard-h'));
    expect(r.container.querySelectorAll('#d-body .tcard-open')).toHaveLength(0);
    r.unmount();
  });

  it('an Events row has a button that opens and closes it', async () => {
    const r = await turnPanel('Events');
    const b = expectKeyboardButton(r.container.querySelector('#d-body tr.ev button'));
    expect(b.getAttribute('aria-expanded')).toBe('false');
    // Two tools asked for in the same second get different names.
    const names = Array.from(r.container.querySelectorAll('#d-body tr.ev button')).map((x) => x.getAttribute('aria-label'));
    const asked = names.filter((n) => n!.startsWith('tool.requested'));
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain('Alpha');
    expect(asked[1]).toContain('Beta');
    await click(b);
    expect(r.container.querySelectorAll('#d-body tr.ev-open')).toHaveLength(1);
    expect(r.container.querySelector('#d-body tr.ev button')!.getAttribute('aria-expanded')).toBe('true');
    await click(r.container.querySelector('#d-body tr.ev button'));
    expect(r.container.querySelectorAll('#d-body tr.ev-open')).toHaveLength(0);
    r.unmount();
  });

  it('a Model calls row has a button that opens and closes it', async () => {
    const r = await turnPanel('Model calls');
    const b = expectKeyboardButton(r.container.querySelector('#d-body tr.ev button'));
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(b.getAttribute('aria-label')).toBe('Model call 1');
    await click(b);
    expect(r.container.querySelectorAll('#d-body tr.ev-open')).toHaveLength(1);
    expect(r.container.querySelector('#d-body tr.ev button')!.getAttribute('aria-expanded')).toBe('true');
    await click(r.container.querySelector('#d-body tr.ev button'));
    expect(r.container.querySelectorAll('#d-body tr.ev-open')).toHaveLength(0);
    r.unmount();
  });

  it('a turn row has a button that opens the turn', async () => {
    const s = await session();
    const onSelectTurn = vi.fn();
    const r = await render(<SessionPanel session={s} agentName="claude" onSelectTurn={onSelectTurn} />);
    const b = expectKeyboardButton(r.container.querySelectorAll('#d-body table.turns tr.ev')[1]?.querySelector('button'));
    await click(b);
    expect(onSelectTurn).toHaveBeenCalledTimes(1);
    expect(onSelectTurn.mock.calls[0][0].id).toBe(s.turnsList[1].id);
    r.unmount();
  });

  it('a tool call row in a call has a button that opens the tool call', async () => {
    const turn = (await session()).turnsList[0];
    const call = callGroups(turn.detail!).groups[0];
    const onOpenEvent = vi.fn();
    const r = await render(<CallPanel turn={turn} call={call} files={{ session: turn.sessionId }} tab="reply" onTab={() => undefined} onOpenEvent={onOpenEvent} />);
    const b = expectKeyboardButton(r.container.querySelectorAll('#d-body table.asked tr.ev')[1]?.querySelector('button'));
    await click(b);
    expect(onOpenEvent).toHaveBeenCalledTimes(1);
    expect(onOpenEvent).toHaveBeenCalledWith(turn, call.tools[1].requested.id);
    r.unmount();
  });
});
