// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, Combo, Select, Switch } from '../components/Controls';
import { click, render, selectIn, unmountAll } from './helpers';

afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
});

const key = async (el: Element, k: string) =>
  act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  });
const menu = () => document.querySelector('[role="listbox"]');

const OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta', disabled: true },
  { value: 'c', label: 'Gamma', hint: 'quiet' },
];

const Picker: React.FC<{ onChange?: (v: string) => void }> = ({ onChange }) => {
  const [v, setV] = useState('a');
  return (
    <Select
      name="x"
      label="X"
      value={v}
      options={OPTIONS}
      onChange={(n) => {
        setV(n);
        onChange?.(n);
      }}
    />
  );
};

describe('Select', () => {
  it('opens a menu with a tick on the value, picks with a click, and closes', async () => {
    const onChange = vi.fn();
    const r = await render(<Picker onChange={onChange} />);
    const sel = selectIn(r.container, 'x')!;
    expect(sel.textContent).toBe('Alpha');
    expect(sel.getAttribute('aria-expanded')).toBe('false');
    await click(sel);
    expect(sel.getAttribute('aria-expanded')).toBe('true');
    const opts = [...menu()!.querySelectorAll('[role="option"]')] as HTMLButtonElement[];
    expect(opts.map((o) => o.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(opts[0].querySelector('.ck')!.textContent).toBe('✓');
    expect(opts[1].disabled).toBe(true);
    await click(opts[2]);
    expect(onChange).toHaveBeenCalledWith('c');
    expect(menu()).toBeNull();
    expect(sel.value).toBe('c');
  });

  it('moves with the arrow keys past a disabled option, picks with Enter, and Escape closes the menu only', async () => {
    const outer = vi.fn();
    const r = await render(
      <div onKeyDown={(e) => e.key === 'Escape' && outer()}>
        <Picker />
      </div>
    );
    const sel = selectIn(r.container, 'x')!;
    await key(sel, 'ArrowDown'); // opens on the value
    expect(menu()).not.toBeNull();
    await key(sel, 'ArrowDown'); // Beta is disabled: Gamma
    expect(menu()!.querySelector('.act')!.textContent).toContain('Gamma');
    await key(sel, 'Enter');
    expect(sel.value).toBe('c');
    await key(sel, 'ArrowDown');
    await key(sel, 'Escape');
    expect(menu()).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    // With the menu shut, Escape goes on to the dialog around it.
    await key(sel, 'Escape');
    expect(outer).toHaveBeenCalledTimes(1);
  });

  it('keeps focus on the trigger and exposes the active option in its popup', async () => {
    const r = await render(<Picker />);
    const sel = selectIn(r.container, 'x')!;
    const activeOption = () => document.getElementById(sel.getAttribute('aria-activedescendant') ?? '');

    await key(sel, 'ArrowDown');
    const popup = menu()!;
    const alphaId = activeOption()!.id;
    expect(document.getElementById(sel.getAttribute('aria-controls')!)).toBe(popup);
    expect(activeOption()).toBe(popup.querySelector('[data-value="a"]'));
    expect(document.activeElement).toBe(sel);

    await key(sel, 'ArrowDown');
    const gamma = popup.querySelector('[data-value="c"]');
    expect(activeOption()).toBe(gamma);
    expect(gamma?.getAttribute('tabindex')).toBe('-1');
    await key(sel, 'ArrowUp');
    expect(activeOption()?.id).toBe(alphaId);
    await key(sel, 'g');
    expect(activeOption()).toBe(gamma);
    expect(document.activeElement).toBe(sel);

    await key(sel, 'Escape');
    expect(sel.hasAttribute('aria-controls')).toBe(false);
    expect(sel.hasAttribute('aria-activedescendant')).toBe(false);
    expect(document.activeElement).toBe(sel);
    await key(sel, 'ArrowDown');
    expect(menu()!.id).toBe(popup.id);
    expect(activeOption()?.id).toBe(alphaId);
  });

  it('a letter moves to the next option it starts, past a disabled one, and wraps', async () => {
    const r = await render(
      <Select
        name="z"
        label="Z"
        value="a"
        options={[...OPTIONS, { value: 'd', label: 'Gold' }, { value: 'e', label: 'beta two' }]}
        onChange={() => {}}
      />
    );
    const sel = selectIn(r.container, 'z')!;
    await click(sel);
    const act_ = () => menu()!.querySelector('.act')!.textContent;
    await key(sel, 'g');
    expect(act_()).toContain('Gamma');
    await key(sel, 'G');
    expect(act_()).toContain('Gold');
    await key(sel, 'g');
    expect(act_()).toContain('Gamma');
    // Beta is disabled: b goes to "beta two".
    await key(sel, 'b');
    expect(act_()).toContain('beta two');
    // No option starts with q: the active one stays.
    await key(sel, 'q');
    expect(act_()).toContain('beta two');
  });

  it('closes on a click outside, and a disabled one does not open', async () => {
    const r = await render(
      <>
        <Picker />
        <Select name="y" label="Y" value="" placeholder="Pick one" options={OPTIONS} onChange={() => {}} disabled />
      </>
    );
    await click(selectIn(r.container, 'x'));
    expect(menu()).not.toBeNull();
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(menu()).toBeNull();
    const y = selectIn(r.container, 'y')!;
    expect(y.textContent).toBe('Pick one');
    expect(y.disabled).toBe(true);
  });
});

describe('Combo, Switch and Button', () => {
  it('Combo suggests what matches the text, and a suggestion fills it', async () => {
    const Box: React.FC = () => {
      const [v, setV] = useState('');
      return <Combo name="m" label="Model" value={v} onChange={setV} suggestions={['sonnet', 'opus', 'haiku']} />;
    };
    const r = await render(<Box />);
    const input = r.container.querySelector('input[name="m"]') as HTMLInputElement;
    await act(async () => {
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.focus();
    });
    expect([...menu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'))).toEqual(['sonnet', 'opus', 'haiku']);
    await click(menu()!.querySelector('[data-value="opus"]'));
    expect(input.value).toBe('opus');
    expect(menu()).toBeNull();
  });

  it('Combo closes on Tab, and ArrowUp from no suggestion goes to the last', async () => {
    const Box: React.FC = () => {
      const [v, setV] = useState('');
      return <Combo name="m" label="Model" value={v} onChange={setV} suggestions={['sonnet', 'opus', 'haiku']} />;
    };
    const r = await render(<Box />);
    const input = r.container.querySelector('input[name="m"]') as HTMLInputElement;
    await act(async () => input.focus());
    expect(menu()).not.toBeNull();
    await key(input, 'Tab');
    expect(menu()).toBeNull();
    await key(input, 'ArrowUp');
    expect(menu()!.querySelector('.act')!.getAttribute('data-value')).toBe('haiku');
    await key(input, 'Enter');
    expect(input.value).toBe('haiku');
    expect(menu()).toBeNull();
  });

  it('Combo opens again on a click after Escape closed it', async () => {
    const Box: React.FC = () => {
      const [v, setV] = useState('');
      return <Combo name="m" label="Model" value={v} onChange={setV} suggestions={['sonnet', 'opus', 'haiku']} />;
    };
    const r = await render(<Box />);
    const input = r.container.querySelector('input[name="m"]') as HTMLInputElement;
    await act(async () => input.focus());
    expect(menu()).not.toBeNull();
    await key(input, 'Escape');
    expect(menu()).toBeNull();
    // Still focused, so no focus event comes: the click alone opens it.
    await click(input);
    expect(menu()).not.toBeNull();
    // A pick closes it, and a click after that opens it again too.
    await click(menu()!.querySelector('[data-value="opus"]'));
    expect(menu()).toBeNull();
    await click(input);
    expect([...menu()!.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('data-value'))).toEqual(['sonnet', 'opus', 'haiku']);
  });

  it('Switch says its state and flips on a click', async () => {
    const One: React.FC = () => {
      const [b, setB] = useState(true);
      return <Switch name="b" label="On" on={b} onChange={setB} />;
    };
    const r = await render(<One />);
    const b = r.container.querySelector('[name="b"]')!;
    expect([b.getAttribute('role'), b.getAttribute('aria-checked')]).toEqual(['switch', 'true']);
    await click(b);
    expect(b.getAttribute('aria-checked')).toBe('false');
  });

  it('Button is a plain button in one of the three looks', async () => {
    const r = await render(
      <>
        <Button kind="primary" className="go-x">Go</Button>
        <Button kind="secondary" small>Back</Button>
      </>,
    );
    const [a, b] = Array.from(r.container.querySelectorAll('button'));
    expect([a.getAttribute('type'), a.className]).toEqual(['button', 'btn btn-primary go-x']);
    expect(b.className).toBe('btn btn-secondary btn-sm');
  });
});

// The cockpit draws every control itself: no screen uses the browser's own
// select, checkbox, radio button or suggestion list.
describe('no browser-drawn controls', () => {
  it('no component writes a select, a checkbox or radio input, or a datalist', () => {
    const files = {
      ...import.meta.glob('../components/*.tsx', { query: '?raw', import: 'default', eager: true }),
      ...import.meta.glob('../*.tsx', { query: '?raw', import: 'default', eager: true }),
    } as Record<string, string>;
    expect(Object.keys(files).length).toBeGreaterThan(20);
    const found = Object.entries(files)
      .filter(([, src]) => /<select\b|<datalist\b|type=["'](checkbox|radio)["']/.test(src))
      .map(([f]) => f);
    expect(found).toEqual([]);
  });
});
