import { describe, expect, it, vi } from 'vitest';
import { saveDetectedAgent } from '../data/saveDetected';
import { AgentFields } from '../types';

const fields = { name: 'Claude Code', access: 'subscription', harness: 'claude' };
const taken = { ...fields, id: 'other', name: 'CLAUDE CODE', harness: 'codex' };

describe('saving a detected agent', () => {
  it('skips names used by another harness, including a concurrent create', async () => {
    const create = vi.fn(async (f: AgentFields) => ({ ...f, id: 'new' }))
      .mockRejectedValueOnce(new Error('conflict'));
    const list = async () => [taken, { ...taken, name: 'Claude Code (2)' }];
    const saved = await saveDetectedAgent(fields, [taken], create, list);
    expect(saved.name).toBe('Claude Code (3)');
    expect(create.mock.calls.map(([f]) => f.name)).toEqual(['Claude Code (2)', 'Claude Code (3)']);
  });

  it('recovers an exact configuration after a lost reply without creating a duplicate', async () => {
    const existing = { ...fields, id: 'created' };
    const create = vi.fn().mockRejectedValue(new Error('connection lost'));
    expect(await saveDetectedAgent(fields, [], create, async () => [existing])).toBe(existing);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
