// A role file: a markdown file whose front matter names a role, such as the
// roles in agency-agents. Only `name` and `description` are read; every other
// key is left alone, so any markdown file with that front matter works.
//
// The front matter is the small block between two `---` lines at the top of
// the file:
//
//   ---
//   name: Reviewer
//   description: Reads diffs and finds what would break.
//   ---
//
// It is parsed here, without a YAML dependency, because only two plain fields
// are needed. Quoted values and `|`/`>` blocks are understood, and anything
// else is skipped rather than refused.

export interface RoleFile {
  name?: string;
  description?: string;
}

const NO_FRONT_MATTER =
  "No front matter found. A role file starts with --- and has name and description between it and the next ---.";
const NO_CLOSING = 'The front matter has no closing ---.';
const NO_FIELDS = 'The front matter has no name or description.';
const UNTERMINATED_QUOTE = 'A quoted field in the role file has no closing quote.';
const TRAILING_TEXT = 'Unexpected text after a quoted field in the role file.';

function unescapeDoubleQuoted(inner: string): string {
  const escapes: Record<string, string> = {
    '"': '"',
    '\\': '\\',
    '/': '/',
    b: '\b',
    f: '\f',
    n: '\n',
    r: '\r',
    t: '\t',
  };
  return inner.replace(/\\(["\\/bfnrt])/g, (_, c: string) => escapes[c] ?? c);
}

// unquote reads a one-line YAML value: a quoted string (before any trailing
// comment), or plain text with a trailing comment removed.
function unquote(raw: string): string {
  const v = raw.trim();
  if (v.startsWith('"')) {
    let end = -1;
    for (let i = 1; i < v.length; i++) {
      if (v[i] === '\\') {
        i++;
        continue;
      }
      if (v[i] === '"') {
        end = i;
        break;
      }
    }
    if (end < 0) throw new Error(UNTERMINATED_QUOTE);
    const rest = v.slice(end + 1);
    if (!/^(?:\s+(?:#.*)?)?$/.test(rest)) throw new Error(TRAILING_TEXT);
    return unescapeDoubleQuoted(v.slice(1, end));
  }
  if (v.startsWith("'")) {
    let end = -1;
    for (let i = 1; i < v.length; i++) {
      if (v[i] === "'") {
        if (v[i + 1] === "'") {
          i++;
          continue;
        }
        end = i;
        break;
      }
    }
    if (end < 0) throw new Error(UNTERMINATED_QUOTE);
    const rest = v.slice(end + 1);
    if (!/^(?:\s+(?:#.*)?)?$/.test(rest)) throw new Error(TRAILING_TEXT);
    return v.slice(1, end).replace(/''/g, "'");
  }
  // YAML starts a comment only at a # after whitespace; a # inside a word is
  // part of the value.
  return v.replace(/\s+#.*$/, '').trim();
}

// blockValue reads the indented lines under `key: |` or `key: >`. Literal
// keeps the line breaks; folded turns a single break between two lines into a
// space and keeps blank lines as breaks.
function blockValue(lines: string[], start: number, style: '|' | '>'): { value: string; next: number } {
  const raw: string[] = [];
  let i = start;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') {
      raw.push('');
      continue;
    }
    if (!/^\s/.test(line)) break;
    raw.push(line);
  }
  // The block's own indent is the least indent of its non-empty lines.
  const indents = raw.filter((l) => l.trim() !== '').map((l) => l.match(/^\s*/)![0].length);
  const indent = indents.length ? Math.min(...indents) : 0;
  const out = raw.map((l) => (l.trim() === '' ? '' : l.slice(indent)));
  // Chomping is not kept: both fields are trimmed by the caller anyway.
  while (out.length && out[out.length - 1] === '') out.pop();
  const joined = out.join('\n');
  return { value: style === '|' ? joined : joined.replace(/([^\n])\n(?=[^\n])/g, '$1 '), next: i };
}

export function parseRoleFile(text: string): RoleFile {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  if (lines.length === 0 || lines[0].trimEnd() !== '---') throw new Error(NO_FRONT_MATTER);
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    if (line === '---' || line === '...') {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error(NO_CLOSING);

  const values: Record<string, string> = {};
  const body = lines.slice(1, end);
  for (let i = 0; i < body.length; i++) {
    const line = body[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const match = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    // A list, a nested map or some other shape: not one of our two keys.
    if (!match) continue;
    const key = match[1];
    if (key !== 'name' && key !== 'description') continue;
    let raw = match[2];
    const block = raw.match(/^([|>])[+-]?\s*(?:#.*)?$/);
    if (block) {
      const read = blockValue(body, i + 1, block[1] as '|' | '>');
      raw = read.value;
      i = read.next - 1;
    } else {
      raw = unquote(raw);
    }
    values[key] = raw.trim();
  }

  const name = values.name || undefined;
  const description = values.description || undefined;
  if (!name && !description) throw new Error(NO_FIELDS);
  return { name, description };
}

// fetchRoleFile reads a role file from a link. Any http(s) address works: it
// is the person's link, not one site's.
export async function fetchRoleFile(url: string): Promise<RoleFile> {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new Error('That is not a link. Paste a full http:// or https:// address.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('A role file link must start with http:// or https://.');
  }
  let res: Response;
  try {
    res = await fetch(parsed.toString());
  } catch (err) {
    throw new Error(`Could not reach ${parsed.host}: ${(err as Error).message}`);
  }
  if (!res.ok) {
    throw new Error(`Could not read the role file: ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`);
  }
  const text = await res.text();
  // A file page (a code host's blob view, say) returns the page around the
  // file, not the file. Say so instead of complaining about its front matter.
  if (/^\s*<!doctype html/i.test(text) || /^\s*<html[\s>]/i.test(text)) {
    throw new Error('That link opened a web page, not the markdown file. Use the file’s raw link.');
  }
  return parseRoleFile(text);
}

// readRoleFile reads a markdown file the person picked from their machine.
export function readRoleFile(file: File): Promise<RoleFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.onload = () => {
      try {
        resolve(parseRoleFile(String(reader.result ?? '')));
      } catch (err) {
        reject(err as Error);
      }
    };
    reader.readAsText(file);
  });
}
