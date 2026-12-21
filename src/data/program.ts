// A shell turn or command is named by the program it runs: the first word of
// its line as typed, after any cd segments, env assignments and a path. What it
// is doing is "running", except for the few programs where another word is
// clearly better. One rule for every program; text only, no icons.
export interface Program {
  name: string;
  verb: string;
}

// Keyed by the program's file name, lowercase.
const VERBS = new Map<string, string>([['coderabbit', 'reviewing']]);

// Words of a line, a quoted part kept inside its word.
const WORD = /(?:[^\s"']|"[^"]*"|'[^']*')+/g;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

// The program a command line runs: the first word of the first command that is
// not a `cd`.
// Leading `cd <path>` segments, each joined to the rest by && or ;.
const LEADING_CD = /^\s*cd(?:\s+(?:"[^"]*"|'[^']*'|[^\s;&]+))?\s*(?:&&|;)\s*/;

const ENV_VALUE_FLAGS = new Set(['-u', '-C', '-S', '-P', '-a', '--unset', '--chdir', '--split-string', '--argv0']);

function skipEnv(words: string[], start: number): number {
  let i = start + 1;
  let parsingFlags = true;
  while (i < words.length) {
    const w = words[i];
    if (ASSIGNMENT.test(w)) {
      i++;
      continue;
    }
    if (parsingFlags && w === '--') {
      parsingFlags = false;
      i++;
      continue;
    }
    if (parsingFlags && ENV_VALUE_FLAGS.has(w)) {
      i += 2;
      continue;
    }
    if (parsingFlags && w.startsWith('-')) {
      i++;
      continue;
    }
    return i;
  }
  return -1;
}

export function programOf(line: string): Program {
  let rest = line.split('\n')[0] ?? '';
  for (let m = LEADING_CD.exec(rest); m; m = LEADING_CD.exec(rest)) rest = rest.slice(m[0].length);
  const first = rest.match(WORD) ?? [];
  let at = first.findIndex((w) => !ASSIGNMENT.test(w));
  const base = (w: string) => w.replace(/^["']|["']$/g, '').split('/').filter(Boolean).pop() ?? '';
  if (at >= 0 && base(first[at]) === 'env') at = skipEnv(first, at);
  const word = at >= 0 ? first[at] : undefined;
  const file = base(word ?? '');
  if (file === '') return { name: 'command', verb: 'running' };
  return { name: file, verb: VERBS.get(file.toLowerCase()) ?? 'running' };
}
