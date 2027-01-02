// The lines a person runs on a machine to add it.

// From the AgentBus README: it installs AgentBus, or updates it.
export const INSTALL_LINE = 'curl -fsSL https://raw.githubusercontent.com/staysup/agentbus/main/install.sh | sh';

// joinLine joins the machine it is run on to the AgentBus at address. The code goes in
// the environment: agentbus join takes none on its command line, which others on the
// machine can read.
export const joinLine = (address: string, code: string): string => `AGENTBUS_JOIN_CODE=${code} agentbus join ${shellWord(address)}`;

// An address as one word of a shell. One in brackets, such as http://[::1]:8787, is a
// pattern to zsh until it is quoted.
const shellWord = (s: string): string => (/^[\w.:/~-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

// onlyHere says address is this computer's own name for itself, which another machine
// cannot reach it by. 0.0.0.0 and [::] are what control listens on to be reached from
// the network: opened as an address, each is the machine that opens it.
export function onlyHere(address: string): boolean {
  try {
    return /^(localhost|.*\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1?\])$/.test(new URL(address).hostname);
  } catch {
    return false;
  }
}
