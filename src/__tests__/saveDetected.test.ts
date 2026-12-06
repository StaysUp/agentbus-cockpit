import { describe, expect, it, vi } from 'vitest';
import { saveDetectedAgent } from '../data/saveDetected';
import { AgentFields } from '../types';

const fields = { name: 'Claude Code', access: 'subscription', harness: 'claude' };
const taken = { ...fields, id: 'other', name: 'CLAUDE CODE', harness: 'codex' };

describe('saving a detected agent', () => {
  it('skips names used by another harness, including a concurrent create', async () => {
    const create = vi.fn(async (f: AgentFields) => ({ ...f, id: 'new' }))
      .mockRejectedValueOnce(new Error('conflict'))
      .mockRejectedValueOnce(new Error('concurrent create'));
    const list = vi.fn().mockResolvedValueOnce([taken]).mockResolvedValueOnce([taken, { ...taken, name: 'Claude Code (2)' }]);
    const saved = await saveDetectedAgent(fields, create, list);
    expect(saved.name).toBe('Claude Code (3)');
    expect(create.mock.calls.map(([f]) => f.name)).toEqual(['Claude Code', 'Claude Code (2)', 'Claude Code (3)']);
  });

  it('recovers an exact configuration after a lost reply without creating a duplicate', async () => {
    const existing = { ...fields, id: 'created' };
    const create = vi.fn().mockRejectedValue(new Error('connection lost'));
    expect(await saveDetectedAgent(fields, create, async () => [existing])).toBe(existing);
    expect(create).toHaveBeenCalledTimes(1);
  });
  it('reports an unconfirmed save if the create reply and reconciliation both fail', async () => {
    const create = vi.fn().mockRejectedValue(new Error('connection lost'));
    const list = vi.fn().mockRejectedValue(new Error('offline'));
    await expect(saveDetectedAgent(fields, create, list)).rejects.toThrow('The agent may have been saved');
    expect(create).toHaveBeenCalledTimes(1);
  });

});
