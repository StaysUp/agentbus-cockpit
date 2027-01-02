// The lines a person runs on a machine to add it.

// From the AgentBus README: it installs AgentBus, or updates it.
export const INSTALL_LINE = 'curl -fsSL https://raw.githubusercontent.com/staysup/agentbus/main/install.sh | sh';

// joinLine joins the machine it is run on to the AgentBus at address. The code goes in
// the environment: agentbus join takes none on its command line, which others on the
// machine can read. Keep the name on the flag so a name like -add-only can't
// be mistaken for an option of join.
export function joinLine(address: string, code: string, name = ''): string {
  const line = `AGENTBUS_JOIN_CODE=${code} agentbus join ${shellWord(address)}`;
  return name ? `${line} -name=${shellWord(name)}` : line;
}

// An address or name as one word of a shell. An address such as http://[::1]:8787 is a
// pattern to zsh until it is quoted.
const shellWord = (s: string): string => (/^[\w.:/~-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

// onlyHere says address is this computer's own name for itself, which another machine
// cannot reach it by.
export function onlyHere(address: string): boolean {
  try {
    return /^(localhost|.*\.localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(address).hostname);
  } catch {
    return false;
  }
}
