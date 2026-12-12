// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractFilesFromTransfer,
  formatAttachmentSize,
  MAX_ATTACHMENT_BYTES,
  MAX_TURN_ATTACHMENTS,
  readAttachments,
  takesAttachments,
  validateAttachmentList,
  validateImageFile,
} from '../data/attachments';
import { LiveDataSource } from '../data/LiveDataSource';
import { ReplayDataSource } from '../data/ReplayDataSource';

describe('attachments helpers', () => {
  it('detects attachment capability from OpenAPI', () => {
    expect(takesAttachments({})).toBe(false);
    expect(takesAttachments({ paths: { '/api/v0/attachments': { post: {} } } })).toBe(true);
    expect(
      takesAttachments({ components: { schemas: { TurnRequest: { properties: { attachments: {} } } } } })
    ).toBe(true);
  });

  it('parses attachment arrays defensively', () => {
    expect(readAttachments(undefined)).toBeUndefined();
    expect(readAttachments([])).toBeUndefined();
    expect(
      readAttachments([
        { id: 'att_1', sha256: 'abc', media_type: 'image/png', name: 'shot.png', size: 120 },
        { id: '', sha256: 'bad', media_type: 'image/png' },
        null,
      ])
    ).toEqual([{ id: 'att_1', sha256: 'abc', media_type: 'image/png', name: 'shot.png', size: 120 }]);
  });

  it('validates allowed image types, empty files, oversize files and batch count', () => {
    expect(validateImageFile({ type: 'image/png', size: 128, name: 'a.png' })).toBeNull();
    expect(validateImageFile({ type: 'image/jpeg', size: 128, name: 'a.jpg' })).toBeNull();
    expect(validateImageFile({ type: 'image/gif', size: 128, name: 'a.gif' })).toBeNull();
    expect(validateImageFile({ type: 'image/webp', size: 128, name: 'a.webp' })).toBeNull();
    expect(validateImageFile({ type: '', size: 128, name: 'dropped.PNG' })).toBeNull();
    expect(validateImageFile({ type: '', size: 128, name: 'x.constructor' })).toMatch(/Unsupported/);
    expect(validateImageFile({ type: '', size: 128, name: 'x.toString' })).toMatch(/Unsupported/);
    expect(validateImageFile({ type: '', size: 128, name: 'x.__proto__' })).toMatch(/Unsupported/);

    expect(validateImageFile({ type: 'image/svg+xml', size: 128, name: 'x.svg' })).toMatch(/Unsupported/);
    expect(validateImageFile({ type: 'application/pdf', size: 128, name: 'x.pdf' })).toMatch(/Unsupported/);
    expect(validateImageFile({ type: 'image/png', size: 0, name: 'empty.png' })).toMatch(/empty/i);
    expect(validateImageFile({ type: 'image/png', size: MAX_ATTACHMENT_BYTES + 1, name: 'big.png' })).toMatch(
      /larger than/i
    );

    const many = Array.from({ length: MAX_TURN_ATTACHMENTS + 2 }, (_, i) => ({
      type: 'image/png',
      size: 64,
      name: `img-${i}.png`,
    }));
    const res = validateAttachmentList(0, many);
    expect(res.accepted).toHaveLength(MAX_TURN_ATTACHMENTS);
    expect(res.error).toMatch(new RegExp(`Up to ${MAX_TURN_ATTACHMENTS}`));
  });

  it('extracts files from DataTransfer without duplicates', () => {
    const f = new File([new Uint8Array([1, 2, 3])], 'clip.png', { type: 'image/png' });
    expect(
      extractFilesFromTransfer({
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => f }],
        files: [f],
      })
    ).toEqual([f]);
    expect(extractFilesFromTransfer({ files: [f] })).toEqual([f]);
  });

  it('formats sizes cleanly', () => {
    expect(formatAttachmentSize(512)).toBe('512 B');
    expect(formatAttachmentSize(2048)).toBe('2 KB');
    expect(formatAttachmentSize(5 * 1024 * 1024)).toBe('5 MB');
  });
});

describe('LiveDataSource attachment methods', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uploads raw bytes with bearer header, fetches blob with bearer header, and sends attachment ids', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.startsWith('http://127.0.0.1:8787/api/v0/attachments?')) {
        return new Response(
          JSON.stringify({
            id: 'att_01',
            sha256: 'a'.repeat(64),
            media_type: 'image/png',
            name: 'shot.png',
            size: 4,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'http://127.0.0.1:8787/api/v0/attachments/att_01') {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url === 'http://127.0.0.1:8787/api/v0/turns') {
        return new Response(JSON.stringify({ session: 's1', turn: 't1', state: 'submitted' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('http://127.0.0.1:8787/api/v0/turns/t1?')) {
        return new Response(
          JSON.stringify({
            turn: {
              id: 't1',
              session: 's1',
              agent: 'claude',
              folder: '/repo',
              state: 'completed',
              prompt: 'check this',
              attachments: [
                { id: 'att_01', sha256: 'a'.repeat(64), media_type: 'image/png', name: 'shot.png', size: 4 },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    const ds = new LiveDataSource({ baseUrl: 'http://127.0.0.1:8787', token: 'secret-tok' });
    const file = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' });
    const uploaded = await ds.uploadAttachment(file, 'shot.png');
    expect(uploaded.id).toBe('att_01');
    expect(calls[0].url).toBe('http://127.0.0.1:8787/api/v0/attachments?name=shot.png');
    expect((calls[0].init?.headers as Record<string, string>)['Authorization']).toBe('Bearer secret-tok');

    const blob = await ds.fetchAttachment('att_01');
    expect(blob.size).toBe(4);
    expect(calls[1].url).not.toContain('secret-tok');
    expect((calls[1].init?.headers as Record<string, string>)['Authorization']).toBe('Bearer secret-tok');

    await ds.sendMessage('s1', { prompt: 'check this', attachments: ['att_01'], agent: 'ag_1' });
    expect(JSON.parse(String(calls[2].init?.body))).toEqual({
      session: 's1',
      prompt: 'check this',
      attachments: ['att_01'],
      agent: 'ag_1',
    });

    const text = await ds.getTurnText('s1', 't1');
    expect(text.attachments).toEqual([
      { id: 'att_01', sha256: 'a'.repeat(64), media_type: 'image/png', name: 'shot.png', size: 4 },
    ]);
  });
});

describe('ReplayDataSource attachments', () => {
  it('preserves attachments recorded on turn.started', async () => {
    const jsonl = JSON.stringify({
      id: 'evt_1',
      seq: 1,
      kind: 'turn.started',
      time: '2026-12-10T09:00:00Z',
      session: 's1',
      turn: 't1',
      text: 'look at this',
      attachments: [
        { id: 'att_01', sha256: 'a'.repeat(64), media_type: 'image/png', name: 'shot.png', size: 42 },
      ],
    });
    const ds = new ReplayDataSource(jsonl);
    const list = await ds.getTurns('s1');
    expect(list.turns).toHaveLength(1);
    expect(list.turns[0].attachments).toEqual([
      { id: 'att_01', sha256: 'a'.repeat(64), media_type: 'image/png', name: 'shot.png', size: 42 },
    ]);
    const detail = await ds.getTurn('s1', 't1');
    expect(detail?.attachments).toEqual(list.turns[0].attachments);
  });
});
