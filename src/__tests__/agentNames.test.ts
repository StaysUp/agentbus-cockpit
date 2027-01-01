import { describe, expect, it } from 'vitest';
import { agentNames, REMOVED_AGENT, rememberAgentNames, saidRemoved, type AgentNameMemory } from '../data/agentNames';

describe('what an agent is called (#394)', () => {
  it('keeps the name an agent had once it leaves the saved list', () => {
    const memory: AgentNameMemory = new Map();
    rememberAgentNames([{ id: 'a_1', name: 'Researcher' }], memory);
    expect(agentNames([], memory).of('a_1', 'claude')).toBe('Researcher');
  });

  it('prefers the current saved name over a remembered one', () => {
    const memory: AgentNameMemory = new Map();
    rememberAgentNames([{ id: 'a_1', name: 'Old name' }], memory);
    expect(agentNames([{ id: 'a_1', name: 'New name' }], memory).of('a_1', 'claude')).toBe('New name');
  });

  it('updates a remembered name when the agent is renamed', () => {
    const memory: AgentNameMemory = new Map();
    rememberAgentNames([{ id: 'a_1', name: 'Researcher' }], memory);
    rememberAgentNames([{ id: 'a_1', name: 'Scout' }], memory);
    expect(memory.get('a_1')).toBe('Scout');
  });

  it('calls one with no known name a removed agent, never by its id or its tool, for a key that sees every agent', () => {
    const names = agentNames([], undefined, true, { seesAll: true });
    expect(names.of('a_9')).toBe(REMOVED_AGENT);
    expect(names.of('a_9', 'claude')).toBe(REMOVED_AGENT);
    expect(names.gone('a_9')).toBe(true);
  });

  it('says of one that is only not listed what is true of a removed one and of a hidden one', () => {
    for (const names of [agentNames([]), agentNames([], undefined, true, { seesAll: false, removed: new Set(['a_8']) })]) {
      expect(names.of('a_9')).toBe('an agent');
      expect(names.of('a_9', 'claude')).toBe('Claude Code');
      expect(names.gone('a_9')).toBe(false);
      expect(names.unlisted('a_9')).toBe(true);
    }
  });

  it('calls one removed that the service says was removed, by its name where that is known', () => {
    const proof = { seesAll: false, removed: new Set(saidRemoved([
      { agent_id: 'a_8', why: "This session's agent was removed, so the session takes no more turns. To go on, start a new session." },
      { agent_id: 'a_7', why: 'its machine was removed' },
      { agent_id: 'a_6' },
    ])) };
    expect([...proof.removed]).toEqual(['a_8']);
    expect(agentNames([], undefined, true, proof).of('a_8', 'claude')).toBe(REMOVED_AGENT);
    expect(agentNames([], new Map([['a_8', 'Scout']]), true, proof).of('a_8')).toBe('Scout');
    expect(agentNames([], undefined, false, proof).gone('a_8')).toBe(false);
  });

  it('calls no one removed while the list is not read, or is behind', () => {
    for (const names of [agentNames(undefined), agentNames([], undefined, false)]) {
      expect(names.of('a_9')).toBe('an agent');
      expect(names.of('a_9', 'claude')).toBe('Claude Code');
      expect(names.gone('a_9')).toBe(false);
    }
    // One that is known is named all the same.
    expect(agentNames([{ id: 'a_1', name: 'Scout' }], undefined, false).of('a_1')).toBe('Scout');
  });

  it("names a harness's own id as the harness, unless an agent has that id", () => {
    expect(agentNames([]).of('claude')).toBe('Claude Code');
    expect(agentNames([]).of('shell')).toBe('shell');
    expect(agentNames([]).of('newtool', 'newtool')).toBe('newtool');
    expect(agentNames([]).gone('claude')).toBe(false);
    expect(agentNames([{ id: 'claude', name: 'General' }]).of('claude')).toBe('General');
  });

  it('leaves a name a person wrote, and names an id they wrote', () => {
    const names = agentNames([{ id: 'a_00000000000000b1', name: 'Scout' }], undefined, true, { seesAll: true });
    expect(['Writer', 'a_00000000000000b1', 'a_00000000000000b2', '[agent]'].map(names.written)).toEqual(['Writer', 'Scout', REMOVED_AGENT, '[agent]']);
  });
});
