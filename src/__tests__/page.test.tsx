// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useHash } from '../page';
import { render, unmountAll } from './helpers';

let changeHash: ((hash: string) => void) | null = null;

function Probe() {
  const [, setHash] = useHash();
  changeHash = setHash;
  return null;
}

afterEach(() => {
  unmountAll();
  changeHash = null;
  window.history.replaceState(null, '', '/');
});

describe('useHash', () => {
  it('preserves the query string when setting and clearing the hash', async () => {
    window.history.replaceState(null, '', '/machines?recorded');
    await render(<Probe />);

    await act(async () => {
      changeHash!('#queue');
    });
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/machines?recorded#queue');

    await act(async () => {
      changeHash!('');
    });
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/machines?recorded');
  });
});
