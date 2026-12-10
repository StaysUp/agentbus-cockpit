// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AttachmentLightbox, primeAttachmentCache, TurnAttachments } from '../components/Attachments';
import { ConvoColumn } from '../components/ConvoColumn';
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

async function pasteFiles(el: HTMLElement, files: File[]): Promise<Event> {
  const ev = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'clipboardData', {
    value: {
      items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })),
      files,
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
    const sendMessage = vi.fn(async () => ({ session: 's1', turn: 'T2', state: 'submitted' as const }));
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
});
