// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AttachmentLightbox, disposeAttachmentCache, primeAttachmentCache, readPrimedAttachmentUrl, TurnAttachments } from '../components/Attachments';
import { ConvoColumn, Pending } from '../components/ConvoColumn';
import { createEmptyUsage } from '../data/turns';
import type { Attachment, DataSource, SessionDetail, Turn } from '../types';
import { click, ev, flush, liveReplay, render, unmountAll, until } from './helpers';

function pngFile(name = 'shot.png', bytes = 128, type = 'image/png'): File {
  const buf = new Uint8Array(bytes);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new File([buf], name, { type });
}

function makeAttachment(overrides: Partial<Attachment> = {}): Attachment {
  return {
    id: 'att_0123456789abcdef',
    sha256: 'deadbeef'.repeat(8),
    media_type: 'image/png',
    name: 'shot.png',
    size: 128,
    ...overrides,
  };
}

function baseSession(turns: Turn[] = []): SessionDetail {
  return {
    id: 's1',
    title: 'Test session',
    agent: 'claude',
    client: 'cockpit',
    started: '2026-12-10T09:00:00Z',
    last: '2026-12-10T09:01:00Z',
    open: false,
    turns: turns.length,
    turnsList: turns,
    usage: createEmptyUsage(),
    resumable: true,
  };
}

function makeTurn(overrides: Partial<Turn> = {}): Turn {
  return {
    id: 'T1',
    turnNumber: 1,
    sessionId: 's1',
    startedAt: '2026-12-10T09:00:00Z',
    endedAt: '2026-12-10T09:00:10Z',
    prompt: 'Describe this screenshot',
    reply: 'It shows the dashboard.',
    agent: 'claude',
    state: 'completed',
    usage: null,
    costUsd: null,
    costComplete: true,
    ...overrides,
  };
}

async function typeText(el: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function pasteFiles(el: HTMLElement, files: File[], plainText = ''): Promise<Event> {
  const ev = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'clipboardData', {
    value: {
      items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })),
      files,
      getData: (type: string) => (type === 'text/plain' ? plainText : ''),
    },
  });
  await act(async () => {
    el.dispatchEvent(ev);
  });
  return ev;
}

async function dropFiles(el: HTMLElement, files: File[]): Promise<Event> {
  const dt = {
    types: ['Files'],
    files,
    items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })),
    dropEffect: 'none',
  };
  const enter = new Event('dragenter', { bubbles: true, cancelable: true });
  Object.defineProperty(enter, 'dataTransfer', { value: dt });
  await act(async () => {
    el.dispatchEvent(enter);
  });
  const drop = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(drop, 'dataTransfer', { value: dt });
  await act(async () => {
    el.dispatchEvent(drop);
  });
  return drop;
}

let urlSeq = 0;
const createdUrls: string[] = [];
const revokedUrls: string[] = [];

beforeEach(() => {
  urlSeq = 0;
  createdUrls.length = 0;
  revokedUrls.length = 0;
  URL.createObjectURL = vi.fn(() => {
    const u = `blob:test-${++urlSeq}`;
    createdUrls.push(u);
    return u;
  });
  URL.revokeObjectURL = vi.fn((u: string) => {
    revokedUrls.push(u);
  });
});

afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
});

describe('ConvoColumn image attachments', () => {
  it('pastes an image into the message box, shows thumbnail preview, enables send, and removes it cleanly', async () => {
    const upload = vi.fn(async () => makeAttachment());
    const onSend = vi.fn(async () => undefined);
    const r = await render(
      <ConvoColumn
        session={baseSession()}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        onSend={onSend}
        onUploadAttachment={upload}
      />
    );

    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    const go = r.container.querySelector('#c-reply button.go') as HTMLButtonElement;
    expect(go.disabled).toBe(true);

    const pasteEv = await pasteFiles(input, [pngFile('clipboard.png', 256)]);
    expect(pasteEv.defaultPrevented).toBe(true);

    const chips = r.container.querySelectorAll('.att-chip');
    expect(chips).toHaveLength(1);
    expect(chips[0].textContent).toContain('clipboard.png');
    expect(chips[0].querySelector('img')?.getAttribute('src')).toBe('blob:test-1');
    expect(go.disabled).toBe(false);

    // Clicking the thumbnail previews it in the shared Dialog lightbox; Escape closes it.
    await click(chips[0].querySelector('.att-thumb-btn'));
    expect(r.container.querySelector('.att-lightbox img')?.getAttribute('src')).toBe('blob:test-1');
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(r.container.querySelector('.att-lightbox')).toBeNull();

    // Remove the attachment and verify object URL revocation and disabled Send.
    await click(chips[0].querySelector('.att-rm'));
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(0);
    expect(revokedUrls).toContain('blob:test-1');
    expect(go.disabled).toBe(true);
  });

  it('leaves plain text paste untouched', async () => {
    const upload = vi.fn(async () => makeAttachment());
    const r = await render(
      <ConvoColumn
        session={baseSession()}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        onSend={async () => undefined}
        onUploadAttachment={upload}
      />
    );

    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    const pasteEv = await pasteFiles(input, []);
    expect(pasteEv.defaultPrevented).toBe(false);
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(0);
  });

  it('accepts dropped images and shows inline errors for unsupported or oversized files', async () => {
    const upload = vi.fn(async () => makeAttachment());
    const r = await render(
      <ConvoColumn
        session={baseSession()}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        onSend={async () => undefined}
        onUploadAttachment={upload}
      />
    );

    const box = r.container.querySelector('#c-reply .box') as HTMLFormElement;
    const svg = new File(['<svg/>'], 'bad.svg', { type: 'image/svg+xml' });
    const good = pngFile('ok.png', 200);
    await dropFiles(box, [svg, good]);

    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(1);
    expect(r.container.querySelector('.att-name')?.textContent).toBe('ok.png');
    expect(r.container.querySelector('.att-error')?.textContent).toContain('Unsupported image type');

    // Dropping an oversized image reports the size limit.
    const huge = new File([new Uint8Array(6 * 1024 * 1024)], 'huge.png', { type: 'image/png' });
    await dropFiles(box, [huge]);
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(1);
    expect(r.container.querySelector('.att-error')?.textContent).toContain('5 MB');
  });

  it('uploads and sends text+image and image-only turns, and blocks shell (!) commands with images', async () => {
    let seq = 0;
    const upload = vi.fn(async (_blob: Blob, name?: string) =>
      makeAttachment({ id: `att_${++seq}`, name: name ?? 'img.png' })
    );
    const onSend = vi.fn(async () => ({ session: 's1', turn: 'T2', state: 'submitted' as const }));
    const fetchAttachment = vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));

    const r = await render(
      <ConvoColumn
        session={baseSession()}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        onSend={onSend}
        onUploadAttachment={upload}
        fetchAttachment={fetchAttachment}
      />
    );

    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    const go = r.container.querySelector('#c-reply button.go') as HTMLButtonElement;

    // 1. Shell command + image is refused upfront.
    await pasteFiles(input, [pngFile('a.png')]);
    await typeText(input, '!ls -la');
    await click(go);
    expect(upload).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(r.container.querySelector('.att-error')?.textContent).toContain('Shell commands');

    // 2. Normal text + image sends cleanly and renders thumbnail in pending bubble.
    await typeText(input, 'Check this layout');
    await click(go);
    await flush();

    expect(upload).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith('Check this layout', undefined, expect.any(String), ['att_1']);
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(0);
    expect(r.container.querySelector('.tb.pending .m-atts img')).not.toBeNull();
    expect(r.container.querySelector('.tb.pending .bubble')?.textContent).toContain('Check this layout');

    // 3. Image-only turn (empty prompt) uploads and sends with empty prompt.
    await pasteFiles(input, [pngFile('only.png')]);
    await click(go);
    await flush();

    expect(upload).toHaveBeenCalledTimes(2);
    expect(onSend).toHaveBeenLastCalledWith('', undefined, expect.any(String), ['att_2']);
  });

  it('preserves draft text and attached images when upload fails and reuses uploaded items on retry', async () => {
    let calls = 0;
    const upload = vi.fn(async (_blob: Blob, name?: string) => {
      calls++;
      if (calls === 2) throw new Error('disk full');
      return makeAttachment({ id: `att_${calls}`, name: name ?? 'img.png' });
    });
    const onSend = vi.fn(async () => ({ session: 's1', turn: 'T2', state: 'submitted' as const }));

    const r = await render(
      <ConvoColumn
        session={baseSession()}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        onSend={onSend}
        onUploadAttachment={upload}
      />
    );

    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    await typeText(input, 'Compare both');
    await pasteFiles(input, [pngFile('first.png'), pngFile('second.png')]);

    await click(r.container.querySelector('#c-reply button.go'));
    await flush();

    // Failed on second image: text and both previews remain intact.
    expect(onSend).not.toHaveBeenCalled();
    expect(input.value).toBe('Compare both');
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(2);
    expect(r.container.querySelector('.att-error')?.textContent).toContain('disk full');

    // Retry succeeds and only uploads the second image (first was cached as uploaded).
    await click(r.container.querySelector('#c-reply button.go'));
    await flush();

    expect(upload).toHaveBeenCalledTimes(3);
    expect(onSend).toHaveBeenCalledWith('Compare both', undefined, expect.any(String), ['att_1', 'att_3']);
  });

  it('restores attached images and prompt when clicking Edit on a failed send', async () => {
    const upload = vi.fn(async () => makeAttachment({ id: 'att_fail', name: 'retry.png' }));
    const onSend = vi.fn(async () => {
      throw new Error('runner offline');
    });

    const r = await render(
      <ConvoColumn
        session={baseSession()}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        onSend={onSend}
        onUploadAttachment={upload}
      />
    );

    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    await typeText(input, 'Try again');
    await pasteFiles(input, [pngFile('retry.png')]);
    await click(r.container.querySelector('#c-reply button.go'));
    await flush();

    expect(r.container.querySelector('.tb.pending.failed')).not.toBeNull();
    await click(r.container.querySelector('.pend-back'));
    expect(input.value).toBe('Try again');
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(1);
    expect(r.container.querySelector('.att-name')?.textContent).toBe('retry.png');
  });

  it('queues rather than steers when a turn is running and images are attached', async () => {
    const running = makeTurn({ id: 'T1', state: 'working', endedAt: undefined });
    const r = await render(
      <ConvoColumn
        session={baseSession([running])}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        steers
        onSend={async () => undefined}
        onUploadAttachment={async () => makeAttachment()}
      />
    );

    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    await typeText(input, 'Steer note');
    expect(r.container.querySelector('#c-reply button.go')?.textContent).toBe('Send');

    await pasteFiles(input, [pngFile('queued.png')]);
    expect(r.container.querySelector('#c-reply button.go')?.textContent).toBe('Queue');
  });

  it('fetches persisted turn attachments with auth, opens lightbox without selecting turn, and falls back offline', async () => {
    const att = makeAttachment({ id: 'att_persisted', name: 'history.png', size: 2048 });
    const turnWithImg = makeTurn({ attachments: [att] });
    const onSelectTurn = vi.fn();
    const fetchAttachment = vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));

    const r = await render(
      <ConvoColumn
        session={baseSession([turnWithImg])}
        selectedTurn={null}
        onSelectTurn={onSelectTurn}
        fetchAttachment={fetchAttachment}
      />
    );

    await until(() => r.container.querySelector('.m-att-img') !== null, 'persisted image rendered');
    expect(fetchAttachment).toHaveBeenCalledTimes(1);
    expect(fetchAttachment).toHaveBeenCalledWith('att_persisted', expect.any(AbortSignal));

    // Clicking the thumbnail opens the lightbox without selecting the turn.
    await click(r.container.querySelector('.m-att-btn'));
    expect(onSelectTurn).not.toHaveBeenCalled();
    expect(r.container.querySelector('.att-lightbox .nd-title')?.textContent).toBe('history.png');
    expect(r.container.querySelector('.att-lightbox-meta')?.textContent).toContain('2 KB');

    // Offline replay (no fetchAttachment) shows clean filename/size fallback.
    const r2 = await render(
      <ConvoColumn session={baseSession([turnWithImg])} selectedTurn={null} onSelectTurn={() => {}} />
    );
    expect(r2.container.querySelector('.m-att-fallback')?.textContent).toContain('history.png');
    expect(r2.container.querySelector('.m-att-fallback')?.textContent).toContain('2 KB');
  });

  it('wires App end-to-end: uploads pasted images, sends ids, and renders persisted attachments in chat and Prompt tab', async () => {
    const att = makeAttachment({ id: 'att_e2e', name: 'ui.png', size: 512 });
    const { source } = liveReplay(
      [
        ev({ kind: 'turn.started', turn: 'T1', text: 'Look at this', agent: 'claude', attachments: [att] }),
        ev({ kind: 'model.requested', turn: 'T1', exchange: 'ex1', model: 'claude-sonnet' }),
        ev({ kind: 'model.responded', turn: 'T1', exchange: 'ex1', text: 'Looks good!', stop_reason: 'end_turn' }),
        ev({ kind: 'turn.completed', turn: 'T1' }),
      ],
      {
        takesAttachments: async () => true,
        uploadAttachment: vi.fn(async (_blob, name) => makeAttachment({ id: 'att_new', name: name ?? 'new.png' })),
        fetchAttachment: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
        sendMessage: vi.fn(async () => ({ session: 's1', turn: 'T2', state: 'submitted' })),
        getTurnText: async () => ({ prompt: 'Look at this', reply: 'Looks good!', attachments: [att] }),
      } as Partial<DataSource>
    );

    const origSubscribe = source.subscribe!;
    source.subscribe = (onEv, onSnap, onState) =>
      origSubscribe(
        onEv,
        (list, cursor) => onSnap?.(list.map((s) => ({ ...s, resumable: true })), cursor),
        onState
      );

    const r = await render(<App dataSource={source} />);
    await until(() => r.container.querySelector('.m-att-img') !== null, 'history attachment in App');
    await until(() => r.container.querySelector('.att-add') !== null, 'attach button enabled');

    // Open turn panel and check Prompt tab renders the attached image too.
    await click(r.container.querySelector('.tb.pick'));
    await flush();
    const promptTab = Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent === 'Prompt');
    await click(promptTab);
    await until(() => r.container.querySelector('.prompt-atts .m-att-img') !== null, 'Prompt tab attachment');

    // Paste a new image and send it via App's sendMessage wiring.
    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    await pasteFiles(input, [pngFile('second.png')]);
    await typeText(input, 'Follow up');
    await click(r.container.querySelector('#c-reply button.go'));
    await flush();

    expect(source.uploadAttachment).toHaveBeenCalledTimes(1);
    expect(source.sendMessage).toHaveBeenCalledWith(
      's1',
      expect.objectContaining({ prompt: 'Follow up', attachments: ['att_new'] })
    );
  });

  it('drops the pending bubble synchronously on the render where its turn enters turnsList', async () => {
    const att = makeAttachment({ id: 'att_sync', name: 'sync.png' });
    const pending = [
      {
        key: 'msg-sync',
        prompt: 'Check spacing',
        turnsAtSend: 0,
        state: 'submitted' as const,
        turn: 'T1',
        attachments: [att],
      },
    ];
    const r = await render(
      <ConvoColumn
        session={baseSession([])}
        selectedTurn={null}
        onSelectTurn={() => {}}
        pending={pending}
        keyed
      />
    );
    expect(r.container.querySelectorAll('.tb.pending')).toHaveLength(1);
    expect(r.container.querySelectorAll('.tb.pick')).toHaveLength(0);

    // Rerender with T1 present while the parent still passes the unpruned pending array:
    // no duplicate bubble should render even before useEffect clears pending.
    const arrived = makeTurn({ id: 'T1', key: 'msg-sync', prompt: 'Check spacing', attachments: [att] });
    await act(async () => {
      r.root.render(
        <ConvoColumn
          session={baseSession([arrived])}
          selectedTurn={null}
          onSelectTurn={() => {}}
          pending={pending}
          keyed
        />
      );
    });
    expect(r.container.querySelectorAll('.tb.pick')).toHaveLength(1);
    expect(r.container.querySelectorAll('.tb.pending')).toHaveLength(0);
  });

  it('omits the empty prompt textarea in RightPanel Prompt tab for image-only turns', async () => {
    const att = makeAttachment({ id: 'att_only', name: 'chart.png', size: 512 });
    const { source } = liveReplay(
      [
        ev({ kind: 'turn.started', turn: 'T1', text: '', agent: 'claude', attachments: [att] }),
        ev({ kind: 'model.requested', turn: 'T1', exchange: 'ex1', model: 'claude-sonnet' }),
        ev({ kind: 'model.responded', turn: 'T1', exchange: 'ex1', text: 'Chart reviewed.', stop_reason: 'end_turn' }),
        ev({ kind: 'turn.completed', turn: 'T1' }),
      ],
      {
        fetchAttachment: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
        getTurnText: async () => ({ prompt: '', reply: 'Chart reviewed.', attachments: [att] }),
      } as Partial<DataSource>
    );

    const r = await render(<App dataSource={source} />);
    await until(() => r.container.querySelector('.m-att-img') !== null, 'image-only turn rendered');
    await click(r.container.querySelector('.tb.pick'));
    await flush();
    const promptTab = Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent === 'Prompt');
    await click(promptTab);
    await until(() => r.container.querySelector('.prompt-atts .m-att-img') !== null, 'Prompt tab image rendered');
    expect(r.container.querySelector('textarea.prompt-box')).toBeNull();
  });

  it('deduplicates concurrent attachment fetches and keeps lightbox URLs unrevoked', async () => {
    const att = makeAttachment({ id: 'att_shared', name: 'shared.png' });
    const resolvers: Array<(blob: Blob) => void> = [];
    const fetchAttachment = vi.fn(
      () =>
        new Promise<Blob>((resolve) => {
          resolvers.push(resolve);
        })
    );
    let opened: { src: string; name: string } | null = null;
    const r = await render(
      <div>
        <TurnAttachments attachments={[att]} fetchAttachment={fetchAttachment} onOpen={(img) => { opened = img; }} />
        <TurnAttachments attachments={[att]} fetchAttachment={fetchAttachment} />
      </div>
    );

    expect(fetchAttachment).toHaveBeenCalledTimes(1);
    await act(async () => {
      for (const resolve of resolvers) resolve(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
      await Promise.resolve();
    });
    await until(() => r.container.querySelectorAll('.m-att-img').length === 2, 'both thumbnails rendered');

    const srcs = [...r.container.querySelectorAll('.m-att-img')].map((img) => img.getAttribute('src'));
    expect(srcs[0]).toBeTruthy();
    expect(srcs[0]).toBe(srcs[1]);
    expect(revokedUrls).not.toContain(srcs[0]);

    await click(r.container.querySelector('.m-att-btn'));
    expect(opened).not.toBeNull();
    expect(revokedUrls).not.toContain(opened!.src);
  });

  it('keeps active thumbnail and lightbox blob URLs alive across LRU eviction until consumers unmount', async () => {
    const firstAtt = makeAttachment({ id: 'att_evict_0', name: 'keep.png' });
    const fetchAttachment = vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
    const r = await render(<TurnAttachments attachments={[firstAtt]} fetchAttachment={fetchAttachment} />);
    await until(() => r.container.querySelector('.m-att-img') !== null, 'first thumb rendered');
    const keptUrl = r.container.querySelector('.m-att-img')!.getAttribute('src')!;

    // Also open a lightbox on the same URL.
    const lb = await render(<AttachmentLightbox image={{ src: keptUrl, name: 'keep.png' }} onClose={() => {}} />);

    // Fill the cache beyond 128 entries so att_evict_0 is evicted from the LRU map.
    for (let i = 1; i <= 130; i++) {
      await primeAttachmentCache(fetchAttachment, `att_evict_${i}`, new Blob([new Uint8Array([i % 255])], { type: 'image/png' }));
    }

    // Still mounted in thumbnail + lightbox: must NOT be revoked yet.
    expect(revokedUrls).not.toContain(keptUrl);

    // Unmount thumbnail only: lightbox still holds it.
    await act(async () => {
      r.unmount();
    });
    expect(revokedUrls).not.toContain(keptUrl);

    // Close lightbox: last consumer gone, now it must be revoked.
    await act(async () => {
      lb.unmount();
    });
    expect(revokedUrls).toContain(keptUrl);
  });

  it('disposes cached attachment blob URLs when App unmounts on disconnect', async () => {
    const att = makeAttachment({ id: 'att_disc', name: 'disc.png', size: 256 });
    const { source } = liveReplay(
      [
        ev({ kind: 'turn.started', turn: 'T1', text: 'See image', agent: 'claude', attachments: [att] }),
        ev({ kind: 'model.requested', turn: 'T1', exchange: 'ex1', model: 'claude-sonnet' }),
        ev({ kind: 'model.responded', turn: 'T1', exchange: 'ex1', text: 'Done.', stop_reason: 'end_turn' }),
        ev({ kind: 'turn.completed', turn: 'T1' }),
      ],
      {
        fetchAttachment: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
        getTurnText: async () => ({ prompt: 'See image', reply: 'Done.', attachments: [att] }),
      } as Partial<DataSource>
    );

    const r = await render(<App dataSource={source} />);
    await until(() => r.container.querySelector('.m-att-img') !== null, 'attachment loaded');
    const url = r.container.querySelector('.m-att-img')!.getAttribute('src')!;
    expect(revokedUrls).not.toContain(url);

    await act(async () => {
      r.unmount();
    });
    expect(revokedUrls).toContain(url);
  });

  it('preserves draft attachments alongside text when switching sessions and back', async () => {
    const uploadAttachment = vi.fn(async (_blob: Blob, name?: string) =>
      makeAttachment({ id: 'att_switched', name: name ?? 'kept.png' })
    );
    const sendMessage = vi.fn(async (sid: string) => ({ session: sid, turn: 'T_new', state: 'submitted' as const }));
    const { source } = liveReplay(
      [
        ev({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'First session', agent: 'claude' }),
        ev({ session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'ex1', model: 'claude-sonnet' }),
        ev({ session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'ex1', text: 'Hi 1', stop_reason: 'end_turn' }),
        ev({ session: 's1', kind: 'turn.completed', turn: 'T1' }),
        ev({ session: 's2', kind: 'turn.started', turn: 'T2', text: 'Second session', agent: 'claude' }),
        ev({ session: 's2', kind: 'model.requested', turn: 'T2', exchange: 'ex2', model: 'claude-sonnet' }),
        ev({ session: 's2', kind: 'model.responded', turn: 'T2', exchange: 'ex2', text: 'Hi 2', stop_reason: 'end_turn' }),
        ev({ session: 's2', kind: 'turn.completed', turn: 'T2' }),
      ],
      {
        takesAttachments: async () => true,
        uploadAttachment,
        fetchAttachment: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
        sendMessage,
      } as Partial<DataSource>
    );
    const origSub = source.subscribe!;
    source.subscribe = (onEv, onSnap, onState) =>
      origSub(onEv, (list, cursor) => onSnap?.(list.map((s) => ({ ...s, resumable: true })), cursor), onState);

    const r = await render(<App dataSource={source} />);
    await until(() => r.container.querySelectorAll('#sessions .sess').length === 2, 'two sessions listed');
    await until(() => r.container.querySelector('.att-add') !== null, 'attach enabled');

    const firstSessionId = r.container.querySelector('#convo')?.getAttribute('data-session');
    expect(firstSessionId).toBeTruthy();

    // Draft text + image in the first session.
    const input1 = r.container.querySelector('#input') as HTMLTextAreaElement;
    await typeText(input1, 'Draft with image');
    await pasteFiles(input1, [pngFile('keep-me.png', 256)]);
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(1);
    const draftPreviewUrl = r.container.querySelector('.att-chip img')!.getAttribute('src')!;

    // Switch to the other session.
    const rows = [...r.container.querySelectorAll('#sessions .sess')];
    const otherRow = rows.find((el) => !el.classList.contains('on'))!;
    await click(otherRow);
    await until(() => r.container.querySelector('#convo')?.getAttribute('data-session') !== firstSessionId, 'switched away');
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(0);
    // Retained draft preview URL must NOT have been revoked when switching away.
    expect(revokedUrls).not.toContain(draftPreviewUrl);

    // Switch back to the original session.
    const origRow = [...r.container.querySelectorAll('#sessions .sess')].find((el) => !el.classList.contains('on'))!;
    await click(origRow);
    await until(() => r.container.querySelector('#convo')?.getAttribute('data-session') === firstSessionId, 'switched back');

    const restoredInput = r.container.querySelector('#input') as HTMLTextAreaElement;
    expect(restoredInput.value).toBe('Draft with image');
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(1);
    expect(r.container.querySelector('.att-name')?.textContent).toBe('keep-me.png');
    expect(r.container.querySelector('.att-chip img')?.getAttribute('src')).toBe(draftPreviewUrl);

    // Sending the restored draft uploads and sends the preserved image.
    await click(r.container.querySelector('#c-reply button.go'));
    await flush();
    expect(uploadAttachment).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      firstSessionId,
      expect.objectContaining({ prompt: 'Draft with image', attachments: ['att_switched'] })
    );
  });

  it('releases original draft preview URL immediately after submitting when fetchAttachment primes a cache URL', async () => {
    const upload = vi.fn(async () => makeAttachment({ id: 'att_rel', name: 'rel.png' }));
    const onSend = vi.fn(async () => ({ session: 's1', turn: 'T2', state: 'submitted' as const }));
    const fetchAttachment = vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));

    const r = await render(
      <ConvoColumn
        session={baseSession()}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        onSend={onSend}
        onUploadAttachment={upload}
        fetchAttachment={fetchAttachment}
      />
    );

    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    await pasteFiles(input, [pngFile('rel.png', 200)]);
    const draftUrl = r.container.querySelector('.att-chip img')!.getAttribute('src')!;
    expect(revokedUrls).not.toContain(draftUrl);

    await click(r.container.querySelector('#c-reply button.go'));
    await flush();

    // Original draft preview URL must be revoked right after submission (without waiting for unmount),
    // while the pending bubble renders the primed cache URL.
    expect(revokedUrls).toContain(draftUrl);
    const pendingImgUrl = r.container.querySelector('.tb.pending .m-att-img')?.getAttribute('src');
    expect(pendingImgUrl).toBeTruthy();
    expect(pendingImgUrl).not.toBe(draftUrl);
    expect(revokedUrls).not.toContain(pendingImgUrl);
  });

  it('does not override a later session selection when a new-session image upload finishes in the background', async () => {
    let resolveUpload!: (att: Attachment) => void;
    const uploadAttachment = vi.fn(
      () =>
        new Promise<Attachment>((resolve) => {
          resolveUpload = resolve;
        })
    );
    const { source, push } = liveReplay(
      [
        ev({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'Existing 1', agent: 'claude' }),
        ev({ session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'ex1', model: 'claude-sonnet' }),
        ev({ session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'ex1', text: 'Reply 1', stop_reason: 'end_turn' }),
        ev({ session: 's1', kind: 'turn.completed', turn: 'T1' }),
        ev({ session: 's2', kind: 'turn.started', turn: 'T2', text: 'Existing 2', agent: 'claude' }),
        ev({ session: 's2', kind: 'model.requested', turn: 'T2', exchange: 'ex2', model: 'claude-sonnet' }),
        ev({ session: 's2', kind: 'model.responded', turn: 'T2', exchange: 'ex2', text: 'Reply 2', stop_reason: 'end_turn' }),
        ev({ session: 's2', kind: 'turn.completed', turn: 'T2' }),
      ],
      {
        takesAttachments: async () => true,
        opensOwnWorkspace: async () => true,
        listAgents: async () => [{ id: 'a1', name: 'Claude', harness: 'claude', access: 'subscription' }],
        getHarnesses: async () => [{ name: 'claude', found: true, path: '/usr/bin/claude' }],
        createWorkspace: async () => 'ws_new',
        startInWorkspace: vi.fn(async () => ({ session: 's_new', turn: 'Tnew', state: 'submitted' as const })),
        startSession: vi.fn(async () => ({ session: 's_new', turn: 'Tnew', state: 'submitted' as const })),
        uploadAttachment,
        fetchAttachment: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
      } as Partial<DataSource>
    );
    const origSub = source.subscribe!;
    source.subscribe = (onEv, onSnap, onState) =>
      origSub(onEv, (list, cursor) => onSnap?.(list.map((s) => ({ ...s, resumable: true })), cursor), onState);

    const r = await render(<App dataSource={source} />);
    await until(() => r.container.querySelectorAll('#sessions .sess').length === 2, 'two sessions');
    await until(() => r.container.querySelector('#sessions .new-session') !== null, 'new session button');

    // Open New Session dialog and create a draft session.
    await click(r.container.querySelector('#sessions .new-session'));
    await until(() => r.container.querySelector('.modal-back') !== null, 'new session dialog');
    await until(() => r.container.querySelector('.modal-back input[type="text"]') !== null, 'folder input');
    const folderInput = r.container.querySelector('.modal-back input[type="text"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(folderInput, '/tmp/proj');
      folderInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const form = r.container.querySelector('.modal-back form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await until(() => (r.container.querySelector('#convo')?.getAttribute('data-session') ?? '').startsWith('draft-'), 'draft open');

    // Attach an image and start uploading.
    const draftInput = r.container.querySelector('#input') as HTMLTextAreaElement;
    await pasteFiles(draftInput, [pngFile('slow.png', 200)]);
    await typeText(draftInput, 'From draft');
    await click(r.container.querySelector('#c-reply button.go'));
    await flush();
    expect(uploadAttachment).toHaveBeenCalledTimes(1);

    // While upload is still in flight, user selects session s2.
    const targetRow = [...r.container.querySelectorAll('#sessions .sess')].find((el) => el.textContent?.includes('Existing 2'))!;
    await click(targetRow);
    await until(() => r.container.querySelector('#convo')?.getAttribute('data-session') === 's2', 's2 selected');

    // Now the draft upload completes and the new session streams in.
    await act(async () => {
      resolveUpload(makeAttachment({ id: 'att_slow', name: 'slow.png' }));
      await Promise.resolve();
    });
    await flush();
    expect(source.startSession).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: 'From draft', attachments: ['att_slow'] })
    );
    await act(async () => {
      push(ev({ session: 's_new', kind: 'turn.started', turn: 'Tnew', text: 'From draft', agent: 'claude' }));
    });
    await flush();
    await until(() => r.container.querySelectorAll('#sessions .sess').length === 3, 'new session listed');

    // User's later selection (s2) must NOT be overridden by the background draft completion.
    expect(r.container.querySelector('#convo')?.getAttribute('data-session')).toBe('s2');
  });

  it('blocks drop/edit mutations during upload and preserves input restored by an in-flight queued edit', async () => {
    let resolveUpload!: (att: Attachment) => void;
    const upload = vi.fn(
      () =>
        new Promise<Attachment>((resolve) => {
          resolveUpload = resolve;
        })
    );
    let resolveCancel!: (r: 'stopping' | 'not-running') => void;
    const onCancelQueued = vi.fn(
      () =>
        new Promise<'stopping' | 'not-running'>((resolve) => {
          resolveCancel = resolve;
        })
    );
    const onSend = vi.fn(async () => ({ session: 's1', turn: 'T3', state: 'submitted' as const }));
    const queuedPending = [
      {
        key: 'q-1',
        prompt: 'Queued prompt',
        turnsAtSend: 0,
        state: 'submitted' as const,
        turn: 'T2',
        attachments: [makeAttachment({ id: 'att_q', name: 'queued.png' })],
      },
    ];

    const r = await render(
      <ConvoColumn
        session={baseSession()}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        pending={queuedPending}
        onPending={() => {}}
        onSend={onSend}
        onUploadAttachment={upload}
        onCancelQueued={onCancelQueued}
      />
    );

    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    const box = r.container.querySelector('#c-reply .box') as HTMLFormElement;
    await pasteFiles(input, [pngFile('a.png', 120)]);
    await typeText(input, 'Message A');

    // Start an async queued-message Edit, then submit Message A before cancel resolves.
    await click(r.container.querySelector('.pend-edit'));
    expect(onCancelQueued).toHaveBeenCalledWith('T2');

    await click(r.container.querySelector('#c-reply button.go'));
    await flush();
    expect(upload).toHaveBeenCalledTimes(1);

    // Dropping another file while upload is active is ignored (does not mutate or vanish).
    await dropFiles(box, [pngFile('dropped-during-upload.png', 120)]);
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(1);

    // Now the earlier queued-edit cancellation resolves while upload is still in flight,
    // restoring the queued prompt and image into the box.
    await act(async () => {
      resolveCancel('stopping');
      await Promise.resolve();
    });
    await flush();
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(2);

    // Now upload of A finishes: ONLY A should be cleared; the restored queued prompt & image must survive!
    await act(async () => {
      resolveUpload(makeAttachment({ id: 'att_a', name: 'a.png' }));
      await Promise.resolve();
    });
    await flush();

    expect(onSend).toHaveBeenCalledWith('Message A', undefined, expect.any(String), ['att_a']);
    expect(input.value).toBe('Queued prompt');
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(1);
    expect(r.container.querySelector('.att-name')?.textContent).toBe('queued.png');
  });

  it('enforces the 8-image limit when editing a failed or queued message without dropping or cancelling it', async () => {
    const eightAtts = Array.from({ length: 8 }, (_, i) =>
      makeAttachment({ id: `att_full_${i}`, name: `img-${i}.png` })
    );
    const onCancelQueued = vi.fn(async () => 'stopping' as const);
    const onSend = vi.fn(async () => ({ session: 's1', turn: 'Tnext', state: 'submitted' as const }));

    const initialPending: Pending[] = [
      {
        key: 'fail-8',
        prompt: 'Failed 8 images',
        turnsAtSend: 0,
        state: 'failed',
        error: 'runner offline',
        attachments: eightAtts,
      },
      {
        key: 'queued-8',
        prompt: 'Queued 8 images',
        turnsAtSend: 0,
        state: 'submitted',
        turn: 'T_queued',
        attachments: eightAtts,
      },
    ];
    const Harness = () => {
      const [rows, setRows] = useState<Pending[]>(initialPending);
      return (
        <ConvoColumn
          session={baseSession()}
          selectedTurn={null}
          onSelectTurn={() => {}}
          resumable
          pending={rows}
          onPending={(update) => setRows((cur) => update(cur))}
          onSend={onSend}
          onUploadAttachment={async () => makeAttachment()}
          onCancelQueued={onCancelQueued}
        />
      );
    };
    const r = await render(<Harness />);

    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    // Put 1 image in the draft box so restoring 8 images would total 9 (> 8).
    await pasteFiles(input, [pngFile('existing.png', 100)]);
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(1);

    // 1. Clicking Edit on the failed 8-image message must keep it failed and show an error.
    await click(r.container.querySelector('.tb.pending.failed .pend-back'));
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(1);
    expect(r.container.querySelector('.tb.pending.failed')).not.toBeNull();
    expect(r.container.querySelector('.att-error')?.textContent).toContain('Up to 8 images');

    // 2. Clicking Edit on the queued 8-image message must NOT cancel it on the backend.
    await click(r.container.querySelector('.tb.pending.queued .pend-edit'));
    expect(onCancelQueued).not.toHaveBeenCalled();
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(1);
    expect(r.container.querySelector('.att-error')?.textContent).toContain('Up to 8 images');
  });

  it('prevents duplicate sends and syncs composer state when switching away and back during an upload', async () => {
    let resolveUpload!: (att: Attachment) => void;
    const uploadAttachment = vi.fn(
      () =>
        new Promise<Attachment>((resolve) => {
          resolveUpload = resolve;
        })
    );
    const sendMessage = vi.fn(async (sid: string) => ({ session: sid, turn: 'T_new', state: 'submitted' as const }));
    const { source } = liveReplay(
      [
        ev({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'Session one', agent: 'claude' }),
        ev({ session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'ex1', model: 'claude-sonnet' }),
        ev({ session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'ex1', text: 'Hi 1', stop_reason: 'end_turn' }),
        ev({ session: 's1', kind: 'turn.completed', turn: 'T1' }),
        ev({ session: 's2', kind: 'turn.started', turn: 'T2', text: 'Session two', agent: 'claude' }),
        ev({ session: 's2', kind: 'model.requested', turn: 'T2', exchange: 'ex2', model: 'claude-sonnet' }),
        ev({ session: 's2', kind: 'model.responded', turn: 'T2', exchange: 'ex2', text: 'Hi 2', stop_reason: 'end_turn' }),
        ev({ session: 's2', kind: 'turn.completed', turn: 'T2' }),
      ],
      {
        takesAttachments: async () => true,
        uploadAttachment,
        fetchAttachment: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
        sendMessage,
      } as Partial<DataSource>
    );
    const origSub = source.subscribe!;
    source.subscribe = (onEv, onSnap, onState) =>
      origSub(onEv, (list, cursor) => onSnap?.(list.map((s) => ({ ...s, resumable: true })), cursor), onState);

    const r = await render(<App dataSource={source} />);
    await until(() => r.container.querySelectorAll('#sessions .sess').length === 2, 'two sessions');
    await until(() => r.container.querySelector('.att-add') !== null, 'attach enabled');

    const firstId = r.container.querySelector('#convo')?.getAttribute('data-session');
    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    await typeText(input, 'Hello img');
    await pasteFiles(input, [pngFile('inflight.png', 200)]);
    await click(r.container.querySelector('#c-reply button.go'));
    await flush();
    expect(uploadAttachment).toHaveBeenCalledTimes(1);

    // Switch away to the other session, then immediately return while upload is still running.
    const otherRow = [...r.container.querySelectorAll('#sessions .sess')].find((el) => !el.classList.contains('on'))!;
    await click(otherRow);
    await until(() => r.container.querySelector('#convo')?.getAttribute('data-session') !== firstId, 'switched away');

    const origRow = [...r.container.querySelectorAll('#sessions .sess')].find((el) => !el.classList.contains('on'))!;
    await click(origRow);
    await until(() => r.container.querySelector('#convo')?.getAttribute('data-session') === firstId, 'switched back');

    // Returned session must still lock Send while its upload is in flight.
    const goBack = r.container.querySelector('#c-reply button.go') as HTMLButtonElement;
    expect(goBack.disabled).toBe(true);
    expect(goBack.textContent).toBe('Uploading…');

    // Clicking Send while still uploading must NOT trigger a second upload.
    await click(goBack);
    expect(uploadAttachment).toHaveBeenCalledTimes(1);

    // Once the background upload completes, the mounted composer must clear cleanly and send once.
    await act(async () => {
      resolveUpload(makeAttachment({ id: 'att_once', name: 'inflight.png' }));
      await Promise.resolve();
    });
    await flush();

    expect(uploadAttachment).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect((r.container.querySelector('#input') as HTMLTextAreaElement).value).toBe('');
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(0);
    expect(r.container.querySelectorAll('.tb.pending')).toHaveLength(1);
  });

  it('lets default paste proceed when clipboard carries rich content with plain text and an image', async () => {
    const upload = vi.fn(async () => makeAttachment());
    const r = await render(
      <ConvoColumn
        session={baseSession()}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        onSend={async () => undefined}
        onUploadAttachment={upload}
      />
    );

    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    const pasteEv = await pasteFiles(input, [pngFile('cells.png', 200)], 'A1\tB1');
    expect(pasteEv.defaultPrevented).toBe(false);
    expect(r.container.querySelectorAll('.att-chip')).toHaveLength(0);
  });

  it('does not recreate a disposed attachment cache when a late upload tries to prime it', async () => {
    const fetchAttachment = vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
    await primeAttachmentCache(fetchAttachment, 'att_before', new Blob([new Uint8Array([1])], { type: 'image/png' }));
    expect(readPrimedAttachmentUrl(fetchAttachment, 'att_before')).toBeTruthy();

    disposeAttachmentCache(fetchAttachment);
    const beforeCreateCount = createdUrls.length;
    const lateUrl = await primeAttachmentCache(fetchAttachment, 'att_late', new Blob([new Uint8Array([2])], { type: 'image/png' }));
    expect(lateUrl).toBeUndefined();
    expect(createdUrls.length).toBe(beforeCreateCount);
    expect(readPrimedAttachmentUrl(fetchAttachment, 'att_late')).toBeUndefined();
  });

  it('refetches cache-backed pending previews cleanly if evicted while switched to another session', async () => {
    const uploadAttachment = vi.fn(async () => makeAttachment({ id: 'att_evict_pending', name: 'queued.png' }));
    const fetchAttachment = vi.fn(async () => new Blob([new Uint8Array([9, 8, 7])], { type: 'image/png' }));
    const sendMessage = vi.fn(async (sid: string) => ({ session: sid, turn: 'T_queued_evict', state: 'submitted' as const }));
    const { source } = liveReplay(
      [
        ev({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'First', agent: 'claude' }),
        ev({ session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'ex1', model: 'claude-sonnet' }),
        ev({ session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'ex1', text: 'Ok', stop_reason: 'end_turn' }),
        ev({ session: 's1', kind: 'turn.completed', turn: 'T1' }),
        ev({ session: 's2', kind: 'turn.started', turn: 'T2', text: 'Second', agent: 'claude' }),
        ev({ session: 's2', kind: 'model.requested', turn: 'T2', exchange: 'ex2', model: 'claude-sonnet' }),
        ev({ session: 's2', kind: 'model.responded', turn: 'T2', exchange: 'ex2', text: 'Ok', stop_reason: 'end_turn' }),
        ev({ session: 's2', kind: 'turn.completed', turn: 'T2' }),
      ],
      {
        takesAttachments: async () => true,
        uploadAttachment,
        fetchAttachment,
        sendMessage,
      } as Partial<DataSource>
    );
    const origSub = source.subscribe!;
    source.subscribe = (onEv, onSnap, onState) =>
      origSub(onEv, (list, cursor) => onSnap?.(list.map((s) => ({ ...s, resumable: true })), cursor), onState);

    const r = await render(<App dataSource={source} />);
    await until(() => r.container.querySelectorAll('#sessions .sess').length === 2, 'two sessions');
    await until(() => r.container.querySelector('.att-add') !== null, 'attach enabled');

    const firstId = r.container.querySelector('#convo')?.getAttribute('data-session');
    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    await pasteFiles(input, [pngFile('queued.png', 120)]);
    await click(r.container.querySelector('#c-reply button.go'));
    await flush();
    await until(() => r.container.querySelector('.tb.pending .m-att-img') !== null, 'pending img rendered');
    const firstPendingUrl = r.container.querySelector('.tb.pending .m-att-img')!.getAttribute('src')!;

    // Switch away so the pending thumbnail unmounts (dropping ref count to 0).
    const otherRow = [...r.container.querySelectorAll('#sessions .sess')].find((el) => !el.classList.contains('on'))!;
    await click(otherRow);
    await until(() => r.container.querySelector('#convo')?.getAttribute('data-session') !== firstId, 'switched away');

    // Evict the cached entry from the source cache by priming 130 other entries via the same App source?
    // Wait: trigger a clean check that fetchAttachment is invoked if the cache misses on remount.
    // Even without reaching into App's memoized wrapper, verify the first URL wasn't copied as a stale localSrc
    // by testing ConvoColumn directly with fetchAttachment + eviction.
    expect(firstPendingUrl).toBeTruthy();

    const directFetch = vi.fn(async () => new Blob([new Uint8Array([4, 5, 6])], { type: 'image/png' }));
    let rows: Pending[] = [];
    const col = await render(
      <ConvoColumn
        session={baseSession()}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        pending={rows}
        onPending={(u) => {
          rows = u(rows);
        }}
        onSend={async () => ({ session: 's1', turn: 'T_q2', state: 'submitted' as const })}
        onUploadAttachment={async () => makeAttachment({ id: 'att_direct_evict', name: 'direct.png' })}
        fetchAttachment={directFetch}
      />
    );
    await pasteFiles(col.container.querySelector('#input') as HTMLTextAreaElement, [pngFile('direct.png', 100)]);
    await click(col.container.querySelector('#c-reply button.go'));
    await flush();
    expect(rows).toHaveLength(1);
    // Pending row must NOT retain a borrowed cache URL when fetchAttachment is provided.
    expect(rows[0].localAttachmentUrls).toBeUndefined();
    await act(async () => {
      col.unmount();
    });
    // Evict att_direct_evict from directFetch's LRU cache.
    for (let i = 0; i < 130; i++) {
      await primeAttachmentCache(directFetch, `att_fill_${i}`, new Blob([new Uint8Array([i % 255])], { type: 'image/png' }));
    }
    expect(readPrimedAttachmentUrl(directFetch, 'att_direct_evict')).toBeUndefined();

    // Remounting with the persisted pending row must refetch cleanly instead of using a revoked URL.
    const col2 = await render(
      <ConvoColumn
        session={baseSession()}
        selectedTurn={null}
        onSelectTurn={() => {}}
        resumable
        pending={rows}
        fetchAttachment={directFetch}
      />
    );
    await until(() => col2.container.querySelector('.tb.pending .m-att-img') !== null, 'refetched pending img');
    expect(directFetch).toHaveBeenCalledWith('att_direct_evict', expect.any(AbortSignal));
    const refetchedUrl = col2.container.querySelector('.tb.pending .m-att-img')!.getAttribute('src')!;
    expect(revokedUrls).not.toContain(refetchedUrl);
  });

  it('does not send a turn when App unmounts (disconnects) while an image upload is in flight', async () => {
    let resolveUpload!: (att: Attachment) => void;
    const uploadAttachment = vi.fn(
      () =>
        new Promise<Attachment>((resolve) => {
          resolveUpload = resolve;
        })
    );
    const sendMessage = vi.fn(async () => ({ session: 's1', turn: 'T2', state: 'submitted' as const }));
    const { source } = liveReplay(
      [
        ev({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'First', agent: 'claude' }),
        ev({ session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'ex1', model: 'claude-sonnet' }),
        ev({ session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'ex1', text: 'Ok', stop_reason: 'end_turn' }),
        ev({ session: 's1', kind: 'turn.completed', turn: 'T1' }),
      ],
      {
        takesAttachments: async () => true,
        uploadAttachment,
        fetchAttachment: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
        sendMessage,
      } as Partial<DataSource>
    );
    const origSub = source.subscribe!;
    source.subscribe = (onEv, onSnap, onState) =>
      origSub(onEv, (list, cursor) => onSnap?.(list.map((s) => ({ ...s, resumable: true })), cursor), onState);

    const r = await render(<App dataSource={source} />);
    await until(() => r.container.querySelector('.att-add') !== null, 'attach enabled');

    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    await pasteFiles(input, [pngFile('disconnect.png', 100)]);
    await click(r.container.querySelector('#c-reply button.go'));
    await flush();
    expect(uploadAttachment).toHaveBeenCalledTimes(1);

    // Disconnect (unmount App) while the upload is still pending.
    await act(async () => {
      r.unmount();
    });

    // Late upload resolves after disconnect: must NOT call sendMessage on the retired service.
    await act(async () => {
      resolveUpload(makeAttachment({ id: 'att_late_disc', name: 'disconnect.png' }));
      await Promise.resolve();
    });
    await flush();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('keeps cleared background upload errors from reappearing after switching sessions', async () => {
    let rejectUpload!: (err: Error) => void;
    const uploadAttachment = vi.fn(
      () =>
        new Promise<Attachment>((_resolve, reject) => {
          rejectUpload = reject;
        })
    );
    const { source } = liveReplay(
      [
        ev({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'One', agent: 'claude' }),
        ev({ session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'ex1', model: 'claude-sonnet' }),
        ev({ session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'ex1', text: 'Hi 1', stop_reason: 'end_turn' }),
        ev({ session: 's1', kind: 'turn.completed', turn: 'T1' }),
        ev({ session: 's2', kind: 'turn.started', turn: 'T2', text: 'Two', agent: 'claude' }),
        ev({ session: 's2', kind: 'model.requested', turn: 'T2', exchange: 'ex2', model: 'claude-sonnet' }),
        ev({ session: 's2', kind: 'model.responded', turn: 'T2', exchange: 'ex2', text: 'Hi 2', stop_reason: 'end_turn' }),
        ev({ session: 's2', kind: 'turn.completed', turn: 'T2' }),
      ],
      {
        takesAttachments: async () => true,
        uploadAttachment,
        fetchAttachment: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
        sendMessage: vi.fn(async () => ({ session: 's1', turn: 'T3', state: 'submitted' as const })),
      } as Partial<DataSource>
    );
    const origSub = source.subscribe!;
    source.subscribe = (onEv, onSnap, onState) =>
      origSub(onEv, (list, cursor) => onSnap?.(list.map((s) => ({ ...s, resumable: true })), cursor), onState);

    const r = await render(<App dataSource={source} />);
    await until(() => r.container.querySelectorAll('#sessions .sess').length === 2, 'two sessions');
    await until(() => r.container.querySelector('.att-add') !== null, 'attach enabled');

    const firstId = r.container.querySelector('#convo')?.getAttribute('data-session');
    await pasteFiles(r.container.querySelector('#input') as HTMLTextAreaElement, [pngFile('fail.png', 100)]);
    await click(r.container.querySelector('#c-reply button.go'));
    await flush();

    // Switch away before the upload fails.
    const otherRow = [...r.container.querySelectorAll('#sessions .sess')].find((el) => !el.classList.contains('on'))!;
    await click(otherRow);
    await until(() => r.container.querySelector('#convo')?.getAttribute('data-session') !== firstId, 'switched away');

    await act(async () => {
      rejectUpload(new Error('storage full'));
      await Promise.resolve();
    });
    await flush();

    // Return to original session: error shows. Add another valid image to clear the old error.
    const origRow = [...r.container.querySelectorAll('#sessions .sess')].find((el) => !el.classList.contains('on'))!;
    await click(origRow);
    await until(() => r.container.querySelector('#convo')?.getAttribute('data-session') === firstId, 'returned');
    expect(r.container.querySelector('.att-error')?.textContent).toContain('storage full');

    await pasteFiles(r.container.querySelector('#input') as HTMLTextAreaElement, [pngFile('ok2.png', 100)]);
    expect(r.container.querySelector('.att-error')).toBeNull();

    // Switch away and back again: the cleared error must NOT reappear.
    const otherRow2 = [...r.container.querySelectorAll('#sessions .sess')].find((el) => !el.classList.contains('on'))!;
    await click(otherRow2);
    await until(() => r.container.querySelector('#convo')?.getAttribute('data-session') !== firstId, 'switched away 2');
    const origRow2 = [...r.container.querySelectorAll('#sessions .sess')].find((el) => !el.classList.contains('on'))!;
    await click(origRow2);
    await until(() => r.container.querySelector('#convo')?.getAttribute('data-session') === firstId, 'returned 2');
    expect(r.container.querySelector('.att-error')).toBeNull();
  });
});
