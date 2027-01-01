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

// A line that runs nothing: blank, or only a comment.
const RUNS_NOTHING = /^\s*(?:#|$)/;
// A trailing backslash that is not itself escaped, with an optional carriage return.
const CONTINUES = /(^|[^\\])((?:\\\\)*)\\\r?$/;

const ENV_VALUE_FLAGS = new Set(['-u', '-C', '-P', '-a', '--unset', '--chdir', '--argv0']);
const SHORT_VALUE_FLAGS = new Set(['u', 'C', 'P', 'a']);

function unquote(w: string): string {
  return (w.startsWith("'") && w.endsWith("'")) || (w.startsWith('"') && w.endsWith('"'))
    ? w.slice(1, -1)
    : w;
}

function splitWords(raw: string): string[] {
  return unquote(raw).match(WORD) ?? [];
}

function envProgram(words: string[], start: number): string | undefined {
  const rest = words.slice(start + 1);
  let i = 0;
  let parsingFlags = true;
  while (i < rest.length) {
    const w = rest[i];
    if (ASSIGNMENT.test(w)) {
      i++;
      continue;
    }
    if (parsingFlags && w === '--') {
      parsingFlags = false;
      i++;
      continue;
    }
    if (parsingFlags && (w === '-S' || w === '--split-string')) {
      if (i + 1 >= rest.length) return undefined;
      rest.splice(i, 2, ...splitWords(rest[i + 1]));
      continue;
    }
    if (parsingFlags && w.startsWith('--split-string=')) {
      rest.splice(i, 1, ...splitWords(w.slice('--split-string='.length)));
      continue;
    }
    if (parsingFlags && ENV_VALUE_FLAGS.has(w)) {
      i += 2;
      continue;
    }
    if (parsingFlags && w.startsWith('-') && !w.startsWith('--')) {
      const letters = [...w.slice(1)];
      const splitAt = letters.indexOf('S');
      const valueAt = letters.findIndex((c) => SHORT_VALUE_FLAGS.has(c));
      if (splitAt >= 0 && (valueAt < 0 || splitAt < valueAt)) {
        const attached = w.slice(1 + splitAt + 1);
        if (attached) {
          rest.splice(i, 1, ...splitWords(attached));
        } else {
          if (i + 1 >= rest.length) return undefined;
          rest.splice(i, 2, ...splitWords(rest[i + 1]));
        }
        continue;
      }
      i += valueAt >= 0 && valueAt === letters.length - 1 ? 2 : 1;
      continue;
    }
    if (parsingFlags && w.startsWith('-')) {
      i++;
      continue;
    }
    return w;
  }
  return undefined;
}

export function programOf(line: string): Program {
  // A line that ends in a backslash goes on in the next one: the shell reads
  // them as one. A backslash that is itself escaped (\\) continues nothing,
  // and neither does one at the end of a comment, which the shell skips whole.
  const lines = line.split('\n');
  const start = lines.findIndex((l) => !RUNS_NOTHING.test(l));
  const parts: string[] = [];
  for (let i = start; i >= 0 && i < lines.length; i++) {
    const goesOn = i + 1 < lines.length && CONTINUES.test(lines[i]);
    parts.push(goesOn ? lines[i].replace(CONTINUES, '$1$2') : lines[i]);
    if (!goesOn) break;
  }
  let rest = parts.join('');
  for (let m = LEADING_CD.exec(rest); m; m = LEADING_CD.exec(rest)) rest = rest.slice(m[0].length);
  const first = rest.match(WORD) ?? [];
  const at = first.findIndex((w) => !ASSIGNMENT.test(w));
  const base = (w: string) => w.replace(/^["']|["']$/g, '').split('/').filter(Boolean).pop() ?? '';
  const word = at >= 0 && base(first[at]) === 'env' ? envProgram(first, at) : at >= 0 ? first[at] : undefined;
  const file = base(word ?? '');
  if (file === '') return { name: 'command', verb: 'running' };
  return { name: file, verb: VERBS.get(file.toLowerCase()) ?? 'running' };
}
