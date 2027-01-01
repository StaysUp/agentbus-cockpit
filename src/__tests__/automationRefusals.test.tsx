// @vitest-environment jsdom
// Every refusal of Check, Add and Run shows once, on screen: by its field when
// that is drawn, else by the buttons, outside what scrolls. Over the two dialogs
// alone, with each field the service names (0.7.6: api/automations.go,
// api/automationstarts.go, api/automationrun.go, packages/automation.go and
// packages/packages.go).
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NewAutomationDialog, RunDialog } from '../components/AutomationForms';
import type { AutomationPlan, AutomationsApi, AutomationView } from '../data/automations';
import { click, flush, render, unmountAll } from './helpers';

const FIELDS = [
  '', 'from', 'from.package', 'file', 'package', 'kind', 'version', 'title', 'description', 'foo', 'call', 'spec', 'needs', 'needs.agents[0]', 'needs.integrations[0]',
  'inputs', 'inputs.type', 'inputs.properties', 'inputs.properties.session.type', 'inputs.required', 'on', 'on.call', 'on.schedule', 'on.schedule.timezone', 'on.event', 'on.event.event', 'on.event.filter.agent',
  'steps', 'steps[0]', 'steps[0].id', 'steps[0].uses', 'steps[0].with', 'steps[0].with.prompt', 'steps[0].needs[0]', 'outputs', 'outputs.result',
  'with', 'with.session', 'with.nothing', 'lines', 'lines.allow[0]', 'lines.forbid[0]',
];
const INPUTS = { properties: { session: { type: 'string' } }, required: ['session'] };
const FILE = 'package: gap_scan\ninputs: {properties: {session: {type: string}}, required: [session]}\n';
const PACKAGE = { package: 'gap_scan', version: 1, inputs: INPUTS, steps: [{ id: 'scan', uses: 'ask_agent', with: { agent: 'Scout', prompt: 'Scan' } }] };
const PLAN: AutomationPlan = { valid: true, package: PACKAGE, lines: { allow: [{ action: 'startTurn', on: 'Agent::Scout' }] } };

const answer = { plan: PLAN, refuse: null as string | null };
const no = async () => {
  if (answer.refuse !== null) throw new Error(answer.refuse);
};
const api = {
  packages: async () => [{ package: 'gap_scan', title: 'Daily gap scan' }],
  packageInputs: async () => INPUTS,
  one: async () => ({ id: 'am_1', added: '', package: { package: 'gap_scan', version: 1, inputs: INPUTS } }) as AutomationView,
  check: async () => (await no(), answer.plan),
  add: async () => (await no(), {} as AutomationView),
  start: async () => (await no(), 'ar_1'),
} as unknown as AutomationsApi;

let scrolledTo: string[] = [];
const proto = Element.prototype as { scrollIntoView?: unknown };
const had = proto.scrollIntoView;
beforeEach(() => {
  Object.assign(answer, { plan: PLAN, refuse: null });
  scrolledTo = [];
  proto.scrollIntoView = function (this: Element) {
    scrolledTo.push(this.textContent!);
    return Promise.resolve(); // as Chrome does
  };
});
afterEach(() => {
  unmountAll();
  proto.scrollIntoView = had;
});

const box = () => document.querySelector('.new-dialog')!;
const type = (name: string, value: string) =>
  act(async () => {
    const el = box().querySelector(`[name="${name}"]`)!;
    Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = async () => {
  await act(async () => void box().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await flush();
};
const shown = (words: string) => [...box().querySelectorAll('[role="alert"]')].filter((x) => x.textContent === words);
// Where the one that shows is: a field's own box, the plan, or by the buttons.
const where = (words: string) => {
  const all = shown(words);
  if (all.length !== 1) return `${all.length} times`;
  if (!all[0].closest('.nd-scroll')) return 'buttons';
  const field = all[0].closest('.nd-field')!;
  return field.classList.contains('auto-plan') ? 'lines' : field.querySelector('[name]')!.getAttribute('name')!;
};
const go = () => box().querySelector('.auto-new-go')!.textContent;

async function openNew(source: string) {
  await render(<NewAutomationDialog api={api} titleOf={(n) => n} onAdded={() => undefined} onClose={() => undefined} />);
  await flush();
  if (source === 'file') await type('file', FILE);
  else {
    await click(box().querySelector('[name="from"]'));
    await click(document.querySelector('[data-value="gap_scan"]'));
  }
  await act(async () => void (await import('yaml')));
  await flush();
  expect(box().querySelector('[name="input-session"]')).not.toBeNull();
}

describe.each(['file', 'package'])('a new automation from a %s', (source) => {
  it('shows a refusal of any field once: with a plan, with none, and as it adds', async () => {
    await openNew(source);
    // Where it belongs, by the field's first word.
    const place = (field: string, lines: boolean) => {
      const head = /^[a-z_]*/.exec(field)![0];
      if (head === 'from') return 'from';
      if (head === 'lines') return lines ? 'lines' : 'buttons';
      if (field === 'with.session') return 'input-session';
      return head && head !== 'with' && source === 'file' ? 'file' : 'buttons';
    };
    for (const field of FIELDS) {
      const words = `${field ? `${field}: ` : ''}it is refused`;
      for (const plan of [{}, { package: PACKAGE }, { lines: PLAN.lines }, PLAN]) {
        answer.plan = { ...plan, valid: false, field, error: words };
        await submit();
        expect(where(words), `${field}, with ${Object.keys(plan)}`).toBe(place(field, 'lines' in plan));
      }
      // The check itself refused, with no plan in the answer: the one before stays.
      answer.refuse = words;
      await submit();
      expect(shown(words).length, `${field}, refused outright`).toBe(1);
      answer.refuse = null;
      answer.plan = PLAN;
      await submit();
      expect(go()).toBe('Add');
      answer.refuse = words;
      await submit();
      expect(where(words), `${field}, as it adds`).toBe(place(field, true));
      answer.refuse = null;
      // Written again, so the next press is a check.
      await type('input-session', `s_${field}`);
      expect(go()).toBe('Check');
    }
  });
});

it('a value the words name is by its input, and each refusal is scrolled to', async () => {
  await openNew('file');
  for (const [field, words, at] of [
    ['with', 'with: session is required', 'input-session'],
    ['steps[0].uses', 'steps[0].uses: names no tool here', 'file'],
    ['', 'your key does not allow this', 'buttons'],
  ]) {
    answer.plan = { valid: false, field, error: words };
    await submit();
    expect(where(words)).toBe(at);
    expect(scrolledTo).toContain(words);
  }
});

it('a refused run shows once, by its input or by the buttons', async () => {
  await render(<RunDialog api={api} name="gap_scan" title="Daily gap scan" onStarted={() => undefined} onClose={() => undefined} />);
  await flush();
  for (const field of FIELDS) {
    answer.refuse = `${field ? `${field}: ` : ''}it is refused`;
    await submit();
    expect(where(answer.refuse), field).toBe('buttons');
  }
  answer.refuse = 'inputs: session is required';
  await submit();
  expect(where(answer.refuse)).toBe('input-session');
});

it('puts the plan on screen before the button says Add, and again for each new one', async () => {
  // What the button said at each scroll, and to what.
  const seen: [string | null, boolean][] = [];
  proto.scrollIntoView = function (this: Element) {
    seen.push([go(), this.classList.contains('auto-plan')]);
  };
  await openNew('file');
  await submit();
  expect(seen).toEqual([['Check', true]]);
  expect(go()).toBe('Add');
  await type('input-session', 's_other');
  expect(go()).toBe('Check');
  // A plan with nothing to say but that it can be added shows too.
  answer.plan = { valid: true };
  await submit();
  expect(box().querySelector('.auto-plan')).not.toBeNull();
  expect(seen).toEqual([['Check', true], ['Check', true]]);
  // One that cannot be added leaves the screen to its refusal.
  await type('input-session', 's_third');
  answer.plan = { ...PLAN, valid: false, field: 'with', error: 'with: session is odd' };
  await submit();
  expect(seen.slice(2).map(([, plan]) => plan)).toEqual([false]);
  expect(go()).toBe('Check');
});
