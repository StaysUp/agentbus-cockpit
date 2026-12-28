// What the next message may do, in the words next to the message box.
// The labels are the ones approved for issue #304. Hover text names only
// what the AgentBus code holds. The line does not say a turn is allowed.
import { describe, expect, it } from 'vitest';
import { turnMay } from '../data/turnMay';
import { SavedAgent, SessionPlace } from '../types';
import {
  MAY_CODEX,
  MAY_COPY,
  MAY_FOLDER,
  MAY_NONE,
  MAY_SCRATCH,
} from '../words';

const writer = (over: Partial<SavedAgent> = {}): SavedAgent => ({
  id: 'a_writer',
  name: 'Writer',
  harness: 'claude',
  access: 'subscription',
  mode: 'direct',
  key_id: 'key_00000000000000dd',
  ...over,
});

const may = (over: {
  place?: SessionPlace;
  agent?: SavedAgent;
  harness?: string;
  command?: boolean;
} = {}) =>
  turnMay({
    place: over.place ?? 'direct',
    agent: over.agent ?? writer(),
    harness: over.harness ?? over.agent?.harness ?? 'claude',
    command: !!over.command,
  });

const shown = [
  may(),
  may({ place: 'copy', agent: writer({ mode: 'copy', box: 'none' }) }),
  may({ place: 'none' }),
  may({ agent: writer({ harness: 'codex', box: 'none' }) }),
  may({ agent: writer({ box: 'none' }) }),
  may({ agent: writer({ harness: 'opencode', box: 'none' }) }),
  may({ agent: writer({ harness: 'agy', box: 'none' }) }),
  may({ command: true }),
  may({ place: 'none', command: true }),
  may({ place: 'copy', command: true }),
];

describe('the label next to the message box', () => {
  it('says a sandboxed folder turn runs without asking', () => {
    expect(may().text).toBe(MAY_FOLDER);
    expect(MAY_FOLDER).toBe('Runs without asking, in a sandbox.');
  });

  it('says a copy is a sandboxed copy, even when the agent asks for no sandbox', () => {
    expect(may({ place: 'copy', agent: writer({ mode: 'copy', box: 'none' }) }).text).toBe(MAY_COPY);
    expect(MAY_COPY).toBe('Runs without asking, on a sandboxed copy.');
  });

  it('says a scratch turn runs in a scratch sandbox', () => {
    expect(may({ place: 'none' }).text).toBe(MAY_SCRATCH);
    expect(MAY_SCRATCH).toBe('Runs without asking, in a scratch sandbox.');
  });

  it('says Codex with no AgentBus sandbox runs in Codex\'s sandbox', () => {
    const codex = writer({ harness: 'codex', box: 'none' });
    expect(may({ agent: codex }).text).toBe(MAY_CODEX);
    expect(may({ place: 'none', agent: codex }).text).toBe(MAY_CODEX);
    expect(MAY_CODEX).toBe("Runs without asking, in Codex's sandbox.");
  });

  it('says any other agent or Shell with no AgentBus sandbox has none', () => {
    expect(may({ agent: writer({ box: 'none' }) }).text).toBe(MAY_NONE);
    expect(may({ agent: writer({ harness: 'opencode', box: 'none' }) }).text).toBe(MAY_NONE);
    expect(may({ agent: writer({ harness: 'agy', box: 'none' }) }).text).toBe(MAY_NONE);
    expect(may({ command: true }).text).toBe(MAY_NONE);
    expect(may({ place: 'none', command: true }).text).toBe(MAY_NONE);
    expect(MAY_NONE).toBe('Runs without asking, with no AgentBus sandbox.');
  });

  it('keeps Shell in the sandbox of a copy', () => {
    expect(may({ place: 'copy', command: true }).text).toBe(MAY_COPY);
  });

  it('does not say a turn will be allowed, or mention a key', () => {
    for (const one of shown) {
      expect(one.text).not.toMatch(/allowed|key/i);
      expect(one.hover).not.toMatch(/\bkey\b|will be allowed|not allowed/i);
    }
  });

  it('does not claim writes stay only in the folder, or that a shell command cannot leave it', () => {
    const sandboxed = may();
    expect(sandboxed.hover).toMatch(/private temp/);
    expect(sandboxed.hover).toMatch(/session cache/);
    expect(sandboxed.hover).toMatch(/Keychain/);
    expect(sandboxed.hover).not.toMatch(/only this folder|writes stay in the folder/i);
    const open = may({ agent: writer({ harness: 'opencode', box: 'none' }) });
    expect(open.hover).toMatch(/does not show that a bash command cannot write outside/);
    const shell = may({ command: true });
    expect(shell.hover).toMatch(/does not show that the command cannot write outside/);
  });

  it('puts the extra write places in the hover, and names the copy', () => {
    expect(may({ place: 'copy' }).hover).toMatch(/the copy/);
    expect(may({ place: 'copy' }).hover).toMatch(/applied/);
  });
});
