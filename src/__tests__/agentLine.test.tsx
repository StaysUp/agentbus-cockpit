// @vitest-environment jsdom
// The line under the agent picker: harness · model · access. A part with no
// value is left out, never shown as "undefined".
import { afterEach, describe, expect, it } from 'vitest';
import { agentLine, agentLineHelp, agentSummary } from '../components/AgentsDialog';
import { NewSessionDialog } from '../components/NewSessionDialog';
import { SavedAgent } from '../types';
import { flush, render, unmountAll } from './helpers';

afterEach(() => unmountAll());

describe('the agent line', () => {
  it('names harness, model and access, one label per access kind', () => {
    const a = { id: 'a1', name: 'x', harness: 'claude', access: 'subscription' } as SavedAgent;
    expect(agentLine(a)).toBe('Claude Code · default model · Subscription');
    expect(agentLine({ ...a, harness: 'opencode', access: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' } as SavedAgent)).toBe(
      'OpenCode · deepseek/deepseek-v4.1-flash · OpenRouter key'
    );
    expect(agentLine({ ...a, access: 'xai' } as SavedAgent)).toBe('Claude Code · default model · xai');
  });

  it('leaves the access out when an agent has none, and never says undefined', () => {
    const a = { id: 'a1', name: 'x', harness: 'claude' } as SavedAgent;
    expect(agentLine(a)).toBe('Claude Code · default model');
    expect(agentLine({ ...a, access: '' } as SavedAgent)).toBe('Claude Code · default model');
  });

  it('explains only the parts shown in the line and in the header summary', () => {
    const sub = { id: 'a1', name: 'x', harness: 'claude', model: 'opus', access: 'subscription' } as SavedAgent;
    expect(agentLineHelp(sub)).toBe('Agent · model · how it gets access to the model');
    expect(agentSummary(sub)).toBe('Agent: Claude Code · model: opus · access: Subscription');

    const bare = { id: 'a1', name: 'x', harness: 'claude' } as SavedAgent;
    expect(agentLineHelp(bare)).toBe('Agent · model');
    expect(agentSummary(bare)).toBe('Agent: Claude Code · model: default');

    const customKey = {
      id: 'a1',
      name: 'x',
      harness: 'opencode',
      model: 'deepseek/deepseek-v4.1-flash',
      access: 'openrouter',
      key_env: 'MY_OPENROUTER_KEY',
    } as SavedAgent;
    expect(agentLineHelp(customKey)).toBe('Agent · model · how it gets access to the model · key variable');
    expect(agentSummary(customKey)).toBe(
      'Agent: OpenCode · model: deepseek/deepseek-v4.1-flash · access: OpenRouter key · key variable: MY_OPENROUTER_KEY'
    );
  });

  it('the New session dialog shows the line without undefined and explains it on hover', async () => {
    const r = await render(
      <NewSessionDialog
        loadAgents={async () => [{ id: 'claude', name: 'Claude Code', harness: 'claude', model: 'opus', access: 'subscription' } as SavedAgent]}
        onStart={async () => {}}
        onClose={() => {}}
      />
    );
    await flush();
    const line = r.container.querySelector('.nd-agent-line');
    expect(line).not.toBeNull();
    expect(line!.textContent).toBe('Claude Code · opus · Subscription');
    expect(line!.getAttribute('title')).toBe('Agent · model · how it gets access to the model');
  });

  it('the New session dialog omits access from both the line and its hover when absent', async () => {
    const r = await render(
      <NewSessionDialog loadAgents={async () => [{ id: 'claude', name: 'Claude Code', harness: 'claude' } as SavedAgent]} onStart={async () => {}} onClose={() => {}} />
    );
    await flush();
    const line = r.container.querySelector('.nd-agent-line');
    expect(line).not.toBeNull();
    expect(line!.textContent).toBe('Claude Code · default model');
    expect(line!.getAttribute('title')).toBe('Agent · model');
    expect(r.container.textContent ?? '').not.toContain('undefined');
  });
});
