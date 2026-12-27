import { describe, expect, it } from 'vitest';
import { connectView } from '../data/LiveDataSource';

describe('connectView', () => {
  it('takes a login that printed nothing yet', () => {
    expect(connectView({ harness: 'claude', state: 'running', output: null as unknown as string[], paste: true }).output).toEqual([]);
  });
  it('keeps the one-time code of a device login', () => {
    const v = connectView({ harness: 'codex', state: 'running', output: [], code: 'ABCD-EFGH2', paste: false });
    expect(v.code).toBe('ABCD-EFGH2');
    expect(v.paste).toBe(false);
  });
  it('asks for a pasted code only when control says so', () => {
    expect(connectView({ harness: 'claude', state: 'running', output: [], paste: true }).paste).toBe(true);
    expect(connectView({ harness: 'codex', state: 'running', output: [] }).paste).toBe(false);
  });
});
