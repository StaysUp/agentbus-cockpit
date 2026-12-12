import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const CI_WORKFLOW_PATH = new URL('../../.github/workflows/ci.yml', import.meta.url);

const REQUIRED_PR_TYPES = [
  'opened',
  'synchronize',
  'reopened',
  'ready_for_review',
  'converted_to_draft',
] as const;

interface ParsedLine {
  indent: number;
  text: string;
  blockText?: string;
}

interface MappingEntry {
  value: string;
  blockText?: string;
  children: ParsedLine[];
}

function stripYamlComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inSingle) {
      if (ch === "'") {
        if (line[i + 1] === "'") {
          i++;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (inDouble) {
      if (ch === '\\') {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).trimEnd();
    }
  }
  return line.trimEnd();
}

function unquote(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  return s;
}

function isBlockScalarHeader(val: string): boolean {
  return /^[|>](?:[+-]\d*|\d+[+-]?)?$/.test(val.trim());
}

function splitMapping(text: string): { key: string; value: string } | null {
  if (text === '-' || text.startsWith('- ')) return null;
  const m = text.match(/^([A-Za-z0-9_.-]+|"[^"]+"|'[^']+')\s*:(?:\s+(.*))?$/);
  if (!m) return null;
  return { key: unquote(m[1]), value: (m[2] ?? '').trim() };
}

function parseLines(src: string): ParsedLine[] {
  const rawLines = src.replace(/\r\n/g, '\n').split('\n');
  const out: ParsedLine[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const stripped = stripYamlComment(rawLines[i]);
    if (stripped.trim() === '') continue;
    const indent = stripped.length - stripped.trimStart().length;
    const text = stripped.trimStart();
    const mapping = splitMapping(text);
    const seqBlock = /^-\s+([|>](?:[+-]\d*|\d+[+-]?)?)$/.test(text);
    if ((mapping && isBlockScalarHeader(mapping.value)) || seqBlock) {
      const blockLines: string[] = [];
      let j = i + 1;
      while (j < rawLines.length) {
        const nextRaw = rawLines[j];
        if (nextRaw.trim() === '') {
          j++;
          continue;
        }
        const nextIndent = nextRaw.length - nextRaw.trimStart().length;
        if (nextIndent <= indent) break;
        blockLines.push(nextRaw.trim());
        j++;
      }
      out.push({ indent, text, blockText: blockLines.join(' ').trim() });
      i = j - 1;
      continue;
    }
    out.push({ indent, text });
  }
  return out;
}

function parseMapping(lines: ParsedLine[]): Record<string, MappingEntry> {
  const map: Record<string, MappingEntry> = {};
  if (lines.length === 0) return map;
  const baseIndent = lines[0].indent;
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (line.indent !== baseIndent) {
      i++;
      continue;
    }
    const kv = splitMapping(line.text);
    let end = i + 1;
    while (end < lines.length && lines[end].indent > baseIndent) end++;
    if (kv) {
      map[kv.key] = {
        value: kv.value,
        blockText: line.blockText,
        children: lines.slice(i + 1, end),
      };
    }
    i = end;
  }
  return map;
}

function parseStringList(entry: MappingEntry | undefined): string[] {
  if (!entry) return [];
  if (entry.value.startsWith('[')) {
    const combined = [entry.value, ...entry.children.map((c) => c.text)].join(' ').trim();
    if (!combined.endsWith(']')) return [];
    const inner = combined.slice(1, -1).trim();
    if (inner === '') return [];
    return inner
      .split(',')
      .map((item) => unquote(item))
      .filter((item) => item.length > 0);
  }
  if (entry.value !== '' || entry.children.length === 0) return [];
  const itemIndent = entry.children[0].indent;
  const items: string[] = [];
  for (const child of entry.children) {
    if (child.indent !== itemIndent) continue;
    const m = child.text.match(/^-\s+(.+)$/);
    if (m) items.push(unquote(m[1]));
  }
  return items;
}

function parseScalar(entry: MappingEntry | undefined): string {
  if (!entry) return '';
  if (entry.blockText !== undefined) return entry.blockText;
  if (entry.value !== '') {
    const combined = [entry.value, ...entry.children.map((c) => c.text)].join(' ');
    return unquote(combined);
  }
  return '';
}

interface ParsedWorkflow {
  pullRequestTypes: string[];
  cancelInProgress: boolean;
  jobs: Record<string, { ifExpr: string }>;
}

function parseWorkflow(src: string): ParsedWorkflow {
  const top = parseMapping(parseLines(src));
  const onMap = top.on ? parseMapping(top.on.children) : {};
  const prMap = onMap.pull_request ? parseMapping(onMap.pull_request.children) : {};
  const concurrencyMap = top.concurrency ? parseMapping(top.concurrency.children) : {};
  const jobsMap = top.jobs ? parseMapping(top.jobs.children) : {};

  const jobs: Record<string, { ifExpr: string }> = {};
  for (const [name, entry] of Object.entries(jobsMap)) {
    const jobFields = parseMapping(entry.children);
    jobs[name] = { ifExpr: parseScalar(jobFields.if) };
  }

  return {
    pullRequestTypes: parseStringList(prMap.types),
    cancelInProgress: parseScalar(concurrencyMap['cancel-in-progress']) === 'true',
    jobs,
  };
}

function isDraftGuardAllowed(expr: string): boolean {
  const cond = expr.trim().replace(/\s+/g, ' ');
  const pushPrefix = "github.event_name == 'push' || ";
  const draftFalse = 'github.event.pull_request.draft == false';
  if (!cond.startsWith(pushPrefix)) return false;
  const rest = cond.slice(pushPrefix.length);
  if (rest === draftFalse) return true;
  if (!rest.startsWith(`(${draftFalse} && `) || !rest.endsWith(')')) return false;

  // Ensure the outer parenthesis wraps the whole PR condition and no ungrouped
  // "||" appears at depth 1 (&& binds tighter than ||), preventing bypasses.
  let depth = 0;
  let inQuote = false;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (ch === "'") {
      if (inQuote && rest[i + 1] === "'") {
        i++;
        continue;
      }
      inQuote = !inQuote;
      continue;
    }
    if (inQuote) continue;
    if (depth === 1 && ch === '|' && rest[i + 1] === '|') return false;
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0 && i !== rest.length - 1) return false;
      if (depth < 0) return false;
    }
  }
  return depth === 0 && !inQuote;
}

function checkWorkflowDraftGuard(src: string): string[] {
  const wf = parseWorkflow(src);
  const errors: string[] = [];

  if (!wf.cancelInProgress) {
    errors.push('concurrency.cancel-in-progress must be true so converting a PR to draft cancels in-flight runs');
  }
  for (const type of REQUIRED_PR_TYPES) {
    if (!wf.pullRequestTypes.includes(type)) {
      errors.push(`on.pull_request.types ([${wf.pullRequestTypes.join(', ')}]) is missing "${type}"`);
    }
  }
  const jobEntries = Object.entries(wf.jobs);
  if (jobEntries.length === 0) {
    errors.push('jobs defines no jobs');
  }
  for (const [name, job] of jobEntries) {
    if (!isDraftGuardAllowed(job.ifExpr)) {
      errors.push(
        `job "${name}" has if "${job.ifExpr}"; want push allowed and pull requests guarded by github.event.pull_request.draft == false`,
      );
    }
  }
  return errors;
}

describe('CI workflow skips draft pull requests', () => {
  it('enforces pull_request event types and job draft guards in .github/workflows/ci.yml', () => {
    const src = readFileSync(CI_WORKFLOW_PATH, 'utf8');
    expect(checkWorkflowDraftGuard(src)).toEqual([]);
  });

  it('catches unguarded workflows, comments, step-level ifs, and precedence bypasses', () => {
    const unguarded = `
name: CI
on:
  push:
    branches: [main]
  pull_request:
    # types: [opened, synchronize, reopened, ready_for_review, converted_to_draft]
concurrency:
  group: ci
  cancel-in-progress: true
jobs:
  test:
    # if: github.event_name == 'push' || github.event.pull_request.draft == false
    runs-on: ubuntu-latest
    steps:
      - name: misleading step if
        if: github.event_name == 'push' || github.event.pull_request.draft == false
        run: |
          if: github.event_name == 'push' || github.event.pull_request.draft == false
          echo ok
`;
    const unguardedErrors = checkWorkflowDraftGuard(unguarded);
    expect(unguardedErrors.some((e) => e.includes('ready_for_review'))).toBe(true);
    expect(unguardedErrors.some((e) => e.includes('converted_to_draft'))).toBe(true);
    expect(unguardedErrors.some((e) => e.includes('job "test"'))).toBe(true);

    const extraUnguardedJob = `
on:
  pull_request:
    types:
      - opened
      - synchronize
      - reopened
      - ready_for_review
      - converted_to_draft
concurrency:
  cancel-in-progress: true
jobs:
  test:
    if: github.event_name == 'push' || github.event.pull_request.draft == false
    runs-on: ubuntu-latest
  lint:
    runs-on: ubuntu-latest
`;
    expect(checkWorkflowDraftGuard(extraUnguardedJob)).toEqual([
      expect.stringContaining('job "lint"'),
    ]);

    expect(isDraftGuardAllowed("github.event_name == 'push' || github.event.pull_request.draft == false")).toBe(true);
    expect(
      isDraftGuardAllowed(
        "github.event_name == 'push' || (github.event.pull_request.draft == false && contains(github.event.pull_request.labels.*.name, 'ci-extra'))",
      ),
    ).toBe(true);
    expect(
      isDraftGuardAllowed(
        "github.event_name == 'push' || (github.event.pull_request.draft == false && a || b)",
      ),
    ).toBe(false);
    expect(
      isDraftGuardAllowed(
        "github.event_name == 'push' || (github.event.pull_request.draft == false && a) || b",
      ),
    ).toBe(false);
    expect(isDraftGuardAllowed('github.event.pull_request.draft == false')).toBe(false);
  });
});
