import { describe, expect, it } from 'vitest';
import {
  agentDisplayName,
  rememberAgentNames,
  rememberedAgentName,
  type AgentNameMemory,
} from '../data/agentNames';

describe('agent names after removal (#394)', () => {
  it('keeps the name an agent had once it leaves the saved list', () => {
    const memory: AgentNameMemory = new Map();
    rememberAgentNames([{ id: 'agt_1', name: 'Researcher' }], memory);
    expect(agentDisplayName('agt_1', [], 'claude', memory)).toBe('Researcher');
  });

  it('prefers the current saved name over a remembered one', () => {
    const memory: AgentNameMemory = new Map();
    rememberAgentNames([{ id: 'agt_1', name: 'Old name' }], memory);
    expect(
      agentDisplayName('agt_1', [{ id: 'agt_1', name: 'New name' }], 'claude', memory),
    ).toBe('New name');
  });

  it('falls back to the harness, never the raw id, when the name was never seen', () => {
    const memory: AgentNameMemory = new Map();
    expect(agentDisplayName('agt_9', [], 'claude', memory)).toBe('Claude Code');
    expect(agentDisplayName('agt_9', [], undefined, memory)).toBe('an agent');
  });

  it('updates a remembered name when the agent is renamed', () => {
    const memory: AgentNameMemory = new Map();
    rememberAgentNames([{ id: 'agt_1', name: 'Researcher' }], memory);
    rememberAgentNames([{ id: 'agt_1', name: 'Scout' }], memory);
    expect(rememberedAgentName('agt_1', memory)).toBe('Scout');
  });

  it('keeps nothing in the browser', () => {
    const memory: AgentNameMemory = new Map();
    rememberAgentNames([{ id: 'agt_1', name: 'Researcher' }], memory);
    expect(memory.get('agt_1')).toBe('Researcher');
  });
});
