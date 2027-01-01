import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('CI workflow', () => {
  it('skips the test job on draft pull requests and triggers when marked ready', () => {
    const prBlock = workflow.match(/^  pull_request:\n((?:    .*\n|\n)*)/m)?.[1] ?? '';
    for (const type of ['opened', 'synchronize', 'reopened', 'ready_for_review', 'converted_to_draft']) {
      expect(prBlock).toMatch(new RegExp(`^    types:[^#\\n]*\\b${type}\\b`, 'm'));
    }

    const testJob = workflow.match(/^  test:\n((?:    .*\n|\n)*?)(?=^    steps:|^  \S|$(?!\n))/m)?.[1] ?? '';
    expect(testJob).toMatch(
      /^    if:\s*github\.event_name == 'push' \|\| github\.event\.pull_request\.draft == false\s*$/m,
    );
  });
});
