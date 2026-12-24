// @vitest-environment jsdom
// An agent's page shows its own key (0.7.3): its lines and what it inherits,
// with the same rows as the keys view, a change of its lines, and its turns'
// cost this week. A new agent shows what its key will inherit. A service
// whose keys hold no lines shows none of it.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { ApiKey, ApiKeysApi } from '../data/apiKeys';
import { Harness, SavedAgent } from '../types';
import { click, flushTurns, render, unmountAll } from './helpers';

const HARNESSES: Harness[] = [{ name: 'claude', label: 'Claude Code', found: true, signed_in: true, access: [{ kind: 'subscription', label: 'Subscription', models: ['opus'] }] } as Harness];
const ROOT: ApiKey = { id: 'key_00000000000000aa', name: 'first key', policy: {}, version: 1, inherits: [] };
const SIGNIN: ApiKey = { id: 'key_00000000000000ee', name: 'cockpit, Chrome, Dec 22', policy: {}, version: 1, made_by: ROOT.id, inherits: [ROOT.id], signin: true };
const OWN: ApiKey = { id: 'key_00000000000000dd', name: 'Writer', policy: { forbid: [{ action: 'send' }] }, version: 2, made_by: ROOT.id, inherits: [ROOT.id], agent: 'a_0123456789abcdef' };
const WRITER = { id: 'a_0123456789abcdef', name: 'Writer', harness: 'claude', access: 'subscription', key_id: OWN.id } as SavedAgent;

function keys(offered = true): ApiKeysApi & { update: ReturnType<typeof vi.fn> } {
  return {
    offered: async () => offered,
    list: async () => [ROOT, SIGNIN, OWN],
    me: async () => SIGNIN,
    create: vi.fn(),
    update: vi.fn(async (_id: string, version: number, policy: object) => ({ ...OWN, version: version + 1, policy })),
    made: vi.fn(),
    revoke: vi.fn(),
    costs: async (by) => (by === 'acting_key' ? [{ id: OWN.id, cost_usd: 0.42, cost_complete: true, calls: 4, not_counted_calls: 0, not_counted: [] }] : []),
  };
}
const dialog = (k: ApiKeysApi, edit?: SavedAgent) =>
  render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} edit={edit} keys={k} />);

afterEach(() => unmountAll());

describe("an agent's key on its page", () => {
  it('shows its lines, what it inherits and its cost, in the same rows as the keys view', async () => {
    const { container: c } = await dialog(keys(), WRITER);
    await flushTurns();
    const k = c.querySelector('.agent-key')!;
    expect(k.querySelector('.key-policy')?.textContent).toBe('Keeps everything the keys above it allow. May not send.');
    expect(k.querySelector('.key-from')?.textContent).toBe(`Inside what first key, ${ROOT.id} allows.`);
    expect(k.querySelector('.key-cost')?.textContent).toBe('Its turns this week: $0.42, 4 model calls.');
    expect(k.textContent).toContain(`${OWN.id}. It has no value`);
  });

  it('changes its lines with the version read', async () => {
    const api = keys();
    const { container: c } = await dialog(api, WRITER);
    await flushTurns();
    await click(c.querySelector('.agent-key .key-change'));
    expect((c.querySelector('.agent-key [name="lines"]') as HTMLTextAreaElement).value).toBe(JSON.stringify(OWN.policy, null, 2));
    // Its Save shows only with a change, and it is the editor's own: it never
    // submits the agent's form.
    expect(c.querySelector('.agent-key .key-save')).toBeNull();
    const box = c.querySelector('.agent-key [name="lines"]') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, '{"forbid": [{"action": "delete"}]}');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect((c.querySelector('.agent-key .key-save') as HTMLButtonElement).type).toBe('button');
    await click(c.querySelector('.agent-key .key-save'));
    await flushTurns();
    expect(api.update).toHaveBeenCalledWith(OWN.id, 2, { forbid: [{ action: 'delete' }] });
  });

  it("a new agent says its key will sit inside the cockpit's key; an older service shows nothing", async () => {
    const { container: c } = await dialog(keys());
    await flushTurns();
    expect(c.querySelector('.agent-key .key-inherits')?.textContent).toBe(`It gets a key of its own, inside what first key, ${ROOT.id}, may do. Keeps everything the keys above it allow.`);
    unmountAll();
    const older = await dialog(keys(false), WRITER);
    await flushTurns();
    expect(older.container.querySelector('.agent-key')).toBeNull();
  });
});
