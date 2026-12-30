import { describe, expect, it } from 'vitest';
import {
  agentDisplayName,
  rememberAgentNames,
  rememberedAgentName,
  type AgentNameStorage,
} from '../data/agentNames';

function memoryStorage(initial: Record<string, string> = {}): AgentNameStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
  };
}

describe('agent names after removal (#394)', () => {
  it('keeps the name an agent had once it leaves the saved list', () => {
    const storage = memoryStorage();
    rememberAgentNames([{ id: 'agt_1', name: 'Researcher' }], storage);
    expect(agentDisplayName('agt_1', [], 'claude', storage)).toBe('Researcher');
  });

  it('prefers the current saved name over a remembered one', () => {
    const storage = memoryStorage();
    rememberAgentNames([{ id: 'agt_1', name: 'Old name' }], storage);
    expect(
      agentDisplayName('agt_1', [{ id: 'agt_1', name: 'New name' }], 'claude', storage),
    ).toBe('New name');
  });

  it('falls back to the harness, never the raw id, when the name was never seen', () => {
    const storage = memoryStorage();
    expect(agentDisplayName('agt_9', [], 'claude', storage)).toBe('Claude Code');
    expect(agentDisplayName('agt_9', [], undefined, storage)).toBe('an agent');
  });

  it('updates a remembered name when the agent is renamed', () => {
    const storage = memoryStorage();
    rememberAgentNames([{ id: 'agt_1', name: 'Researcher' }], storage);
    rememberAgentNames([{ id: 'agt_1', name: 'Scout' }], storage);
    expect(rememberedAgentName('agt_1', storage)).toBe('Scout');
  });

  it('survives corrupt stored data', () => {
    const storage = memoryStorage({ 'agentbus.agentNames.v1': 'not json' });
    expect(agentDisplayName('agt_1', [], 'codex', storage)).toBe('Codex');
    rememberAgentNames([{ id: 'agt_1', name: 'Researcher' }], storage);
    expect(rememberedAgentName('agt_1', storage)).toBe('Researcher');
  });
});
