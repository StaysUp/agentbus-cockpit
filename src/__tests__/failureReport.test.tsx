// @vitest-environment jsdom
// The report a person copies about a command that failed: its exact words, what
// it leaves out, and that "Copied" is said only of a copy that worked.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommandLine } from '../components/CommandLine';
import { failureReport } from '../data/failureReport';
import { ApiCommand } from '../data/jobs';
import { click, render, unmountAll } from './helpers';

const failed = (f: Partial<ApiCommand> = {}): ApiCommand => ({
  id: 'c_1',
  line: 'API_KEY=hunter2 /home/ana/bin/deploy --to prod',
  state: 'failed',
  reason: 'exit',
  session: 's1',
  turn: 'T1',
  workspace: '/home/ana/shop',
  exit_code: 2,
  output: 'open /home/ana/.env: denied\nAPI_KEY=hunter2\n',
  output_bytes: 44,
  duration_ms: 242_000,
  created: '2026-12-01T12:00:00Z',
  ...f,
});

const EXIT = `AgentBus command failure
State: failed
Exit code: 2
Duration: 4m 2s
Output: not truncated`;
const EXIT_WITH_OUTPUT = `${EXIT}

Kept output:
open /home/ana/.env: denied
API_KEY=hunter2`;

describe('the text of a failure report', () => {
  it('has the state, the exit code, the duration and whether the output was cut, and nothing else', () => {
    expect(failureReport(failed())).toBe(EXIT);
  });

  it('says how much was written when the output was cut', () => {
    const text = (output_bytes: number) => failureReport(failed({ output_bytes })).split('\n').at(-1);
    expect(text(90_000)).toBe('Output: truncated (90000 bytes written, at most the last 16384 kept)');
    expect(text(16_385)).toBe('Output: truncated (16385 bytes written, at most the last 16384 kept)');
    expect(text(16_384)).toBe('Output: not truncated');
  });

  it('works with no output, no exit code and no duration', () => {
    const bare = { exit_code: undefined, output: undefined, output_bytes: undefined, duration_ms: undefined };
    const lost = `AgentBus command failure
State: failed
Reason: its runner was lost
Exit code: not reported
Output: none recorded`;
    expect(failureReport(failed({ ...bare, reason: 'runner_lost' }))).toBe(lost);
    // Asked for, but there is none to add.
    expect(failureReport(failed({ ...bare, reason: 'runner_lost' }), true)).toBe(lost);
    expect(failureReport(failed({ ...bare, reason: undefined }))).toBe(lost.replace('Reason: its runner was lost\n', ''));
  });

  it('names a timeout beside the exit code it left', () => {
    expect(failureReport(failed({ reason: 'timeout', timed_out: true, timeout_minutes: 30, exit_code: 137 }))).toBe(
      EXIT.replace('Exit code: 2', 'Reason: timed out after 30 min\nExit code: 137'),
    );
  });

  it("leaves out the API's error text, which can name a path", () => {
    const c = failed({ reason: 'setup', exit_code: undefined, error: 'chdir /home/ana/shop: no such file' });
    expect(failureReport(c)).toBe(EXIT.replace('Exit code: 2', 'Reason: did not start\nExit code: not reported'));
  });

  it('adds the kept output only when asked, as it is', () => {
    expect(failureReport(failed(), true)).toBe(EXIT_WITH_OUTPUT);
  });

  it('an output that is only a line break is nothing to add', () => {
    expect(failureReport(failed({ output: '\n', output_bytes: 1 }), true)).toBe(EXIT);
  });

  it('does not guess when the API gives output but not its size', () => {
    expect(failureReport(failed({ output_bytes: undefined }))).toBe(EXIT.replace('not truncated', 'size not reported'));
  });
});

describe('Copy failure report', () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const withClipboard = (value: unknown) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
  afterEach(() => {
    unmountAll();
    document.body.innerHTML = '';
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else delete (navigator as { clipboard?: unknown }).clipboard;
  });

  const $ = (s: string) => document.querySelector<HTMLElement>(s);
  const shown = () => $('.report-dialog .sh-out')!.textContent;
  const said = () => $('.report-done')!.textContent;
  const refused = () => $('.report-dialog .form-error')?.textContent;
  const open = async (c = failed()) => {
    await render(<CommandLine c={c} />);
    await click($('.cmd-report'));
  };

  it('is offered on a command that failed, with output or without, and on no other', async () => {
    const offered = async (f: Partial<ApiCommand>) => (await render(<CommandLine c={failed(f)} />)).container.querySelector('.cmd-report') !== null;
    expect(await offered({})).toBe(true);
    expect(await offered({ output: undefined, output_bytes: undefined })).toBe(true);
    expect(await offered({ state: 'completed', exit_code: 0 })).toBe(false);
    expect(await offered({ state: 'canceled' })).toBe(false);
    expect(await offered({ state: 'working' })).toBe(false);
  });

  it('copies the text it shows, without the output', async () => {
    const writeText = vi.fn(async () => undefined);
    withClipboard({ writeText });
    await open();
    expect(shown()).toBe(EXIT);
    expect(writeText).not.toHaveBeenCalled();
    await click($('.report-copy'));
    expect(writeText.mock.calls).toEqual([[EXIT]]);
    expect(said()).toBe('Copied');
  });

  it('shows the output before it is copied, and a changed report is not "Copied"', async () => {
    const writeText = vi.fn(async () => undefined);
    withClipboard({ writeText });
    await open();
    await click($('.report-copy'));
    await click($('[name="with_output"]'));
    expect(shown()).toBe(EXIT_WITH_OUTPUT);
    expect(said()).toBe('');
    await click($('.report-copy'));
    expect(writeText.mock.calls).toEqual([[EXIT], [EXIT_WITH_OUTPUT]]);
    expect(said()).toBe('Copied');
  });

  it('has no output to offer when none was kept', async () => {
    await open(failed({ output: undefined, output_bytes: 90_000 }));
    expect(shown()).toContain('Output: truncated (90000 bytes written');
    expect($('[name="with_output"]')).toBeNull();
    unmountAll();
    document.body.innerHTML = '';
    await open(failed({ output: '\n', output_bytes: 1 }));
    expect($('[name="with_output"]')).toBeNull();
  });

  it('says "Copied" only once the copy is done', async () => {
    let finish!: () => void;
    withClipboard({ writeText: () => new Promise<void>((r) => { finish = r; }) });
    await open();
    await click($('.report-copy'));
    expect(said()).toBe('');
    await act(async () => finish());
    expect(said()).toBe('Copied');
  });

  it('a copy that ends after the report changed says nothing of the new one', async () => {
    let finish!: () => void;
    withClipboard({ writeText: () => new Promise<void>((r) => { finish = r; }) });
    await open();
    await click($('.report-copy'));
    await click($('[name="with_output"]'));
    await act(async () => finish());
    expect(said()).toBe('');
  });

  it('is not "Copied" while another copy is on its way, even back on the text copied before', async () => {
    let finish!: () => void;
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockImplementationOnce(() => new Promise<void>((r) => { finish = r; }));
    withClipboard({ writeText });
    await open();
    await click($('.report-copy'));
    expect(said()).toBe('Copied');
    await click($('[name="with_output"]'));
    await click($('.report-copy'));
    await click($('[name="with_output"]'));
    expect(shown()).toBe(EXIT);
    expect(said()).toBe('');
    // The clipboard now holds the other text.
    await act(async () => finish());
    expect(said()).toBe('');
  });

  it.each([
    ['refused', { writeText: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) }],
    ['not there', undefined],
  ])('a clipboard that is %s is said, never as "Copied", and a retry can work', async (_, value) => {
    withClipboard(value);
    await open();
    await click($('.report-copy'));
    expect(said()).toBe('');
    expect(refused()).toBe('It could not be copied. Select the text above and copy it yourself.');
    withClipboard({ writeText: async () => undefined });
    await click($('.report-copy'));
    expect(said()).toBe('Copied');
    expect(refused()).toBeUndefined();
  });
});
