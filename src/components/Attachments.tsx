import React, { useEffect, useState } from 'react';
import type { Attachment } from '../types';
import { formatAttachmentSize } from '../data/attachments';
import { Dialog, DialogActions } from './Dialog';
import { ImageIcon, SmallCloseIcon } from './Icons';

export type FetchAttachmentFn = (id: string, signal?: AbortSignal) => Promise<Blob>;

export interface DraftAttachment {
  localId: string;
  file?: File;
  previewUrl: string;
  // True when this draft created previewUrl via URL.createObjectURL (as opposed to
  // borrowing a cached URL owned by the attachment cache).
  ownsPreviewUrl?: boolean;
  name: string;
  size: number;
  mediaType: string;
  // Set once uploaded to POST /api/v0/attachments so a retry or edit reuses it.
  uploaded?: Attachment;
}

export interface LightboxImage {
  src: string;
  name: string;
  size?: number;
  mediaType?: string;
}

interface CachedImage {
  url: string;
  width: number;
  height: number;
}

// Per-source LRU cache of decoded Object URLs for fetched attachment bytes, paired with
// consumer reference counting so active thumbnails/lightboxes keep their URLs alive across
// eviction or source disposal and release them once the last consumer unmounts.
export const MAX_CACHED_URLS = 128;

interface InFlightFetch {
  promise: Promise<CachedImage>;
  ctl: AbortController;
  waiters: number;
}

interface SourceCache {
  entries: Map<string, CachedImage>;
  inFlight: Map<string, InFlightFetch>;
  disposed: boolean;
}

const sourceCaches = new WeakMap<FetchAttachmentFn, SourceCache>();
const retiredSources = new WeakSet<FetchAttachmentFn>();
const urlRefs = new Map<string, number>();
const pendingRevoke = new Set<string>();

function doRevoke(url: string): void {
  if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

export function retainBlobUrl(url: string): void {
  if (!url) return;
  urlRefs.set(url, (urlRefs.get(url) ?? 0) + 1);
}

export function releaseBlobUrl(url: string): void {
  if (!url) return;
  const next = (urlRefs.get(url) ?? 0) - 1;
  if (next > 0) {
    urlRefs.set(url, next);
    return;
  }
  urlRefs.delete(url);
  if (pendingRevoke.delete(url)) {
    doRevoke(url);
  }
}

// Revoke a blob URL immediately when idle, or defer until its last active consumer releases it.
export function revokeBlobUrl(url: string): void {
  if (!url) return;
  if ((urlRefs.get(url) ?? 0) > 0) {
    pendingRevoke.add(url);
  } else {
    pendingRevoke.delete(url);
    doRevoke(url);
  }
}

function cacheFor(fn: FetchAttachmentFn): SourceCache {
  let cache = sourceCaches.get(fn);
  if (!cache) {
    cache = { entries: new Map(), inFlight: new Map(), disposed: false };
    sourceCaches.set(fn, cache);
  }
  return cache;
}

function peekCachedImage(fn: FetchAttachmentFn, id: string): CachedImage | undefined {
  const cache = sourceCaches.get(fn);
  if (!cache || cache.disposed) return undefined;
  return cache.entries.get(id);
}

function getCachedImage(fn: FetchAttachmentFn, id: string): CachedImage | undefined {
  const cache = sourceCaches.get(fn);
  if (!cache || cache.disposed) return undefined;
  const hit = cache.entries.get(id);
  if (hit !== undefined) {
    // Refresh LRU position.
    cache.entries.delete(id);
    cache.entries.set(id, hit);
  }
  return hit;
}

function setCachedImage(cache: SourceCache, id: string, entry: CachedImage): void {
  if (cache.disposed) {
    revokeBlobUrl(entry.url);
    return;
  }
  const existing = cache.entries.get(id);
  if (existing && existing.url !== entry.url) {
    revokeBlobUrl(existing.url);
  }
  cache.entries.delete(id);
  cache.entries.set(id, entry);
  while (cache.entries.size > MAX_CACHED_URLS) {
    const oldest = cache.entries.entries().next().value as [string, CachedImage] | undefined;
    if (!oldest) break;
    cache.entries.delete(oldest[0]);
    revokeBlobUrl(oldest[1].url);
  }
}

// Mark a source active (re-enables after StrictMode cleanup/remount in dev).
export function activateAttachmentCache(fn: FetchAttachmentFn | undefined): void {
  if (!fn) return;
  retiredSources.delete(fn);
}

// Retire a source's cache (e.g. on disconnect): abort in-flight reads and revoke
// idle blob URLs immediately while letting any still-mounted consumer finish cleanly.
export function disposeAttachmentCache(fn: FetchAttachmentFn | undefined): void {
  if (!fn) return;
  retiredSources.add(fn);
  const cache = sourceCaches.get(fn);
  if (!cache) return;
  cache.disposed = true;
  sourceCaches.delete(fn);
  for (const req of cache.inFlight.values()) req.ctl.abort();
  cache.inFlight.clear();
  for (const entry of cache.entries.values()) revokeBlobUrl(entry.url);
  cache.entries.clear();
}

function acquireAttachmentFetch(
  fn: FetchAttachmentFn,
  id: string
): { promise: Promise<CachedImage>; cancel: () => void } {
  const cache = cacheFor(fn);
  let req = cache.inFlight.get(id);
  if (!req) {
    const ctl = new AbortController();
    const promise = fn(id, ctl.signal)
      .then(async (blob) => {
        const url = URL.createObjectURL(blob);
        const dims = await decodeImageUrl(url);
        if (cache.disposed || ctl.signal.aborted) {
          revokeBlobUrl(url);
          throw new Error('aborted');
        }
        const existing = cache.entries.get(id);
        if (existing) {
          revokeBlobUrl(url);
          return existing;
        }
        const entry: CachedImage = { url, ...dims };
        setCachedImage(cache, id, entry);
        return entry;
      })
      .finally(() => {
        if (cache.inFlight.get(id) === req) cache.inFlight.delete(id);
      });
    req = { promise, ctl, waiters: 0 };
    cache.inFlight.set(id, req);
  }
  req.waiters += 1;
  let released = false;
  const currentReq = req;
  return {
    promise: currentReq.promise,
    cancel: () => {
      if (released) return;
      released = true;
      currentReq.waiters -= 1;
      if (currentReq.waiters <= 0) {
        if (cache.inFlight.get(id) === currentReq) cache.inFlight.delete(id);
        currentReq.ctl.abort();
      }
    },
  };
}

// Pre-decode an Object URL in real browsers before swapping it into an <img> so
// the thumbnail never mounts at 0x0 for one frame while decoding. In jsdom (where
// Image.prototype.decode is absent) this resolves immediately.
export function decodeImageUrl(url: string): Promise<{ width: number; height: number }> {
  if (!url || typeof Image === 'undefined') return Promise.resolve({ width: 0, height: 0 });
  const img = new Image();
  if (typeof img.decode !== 'function') return Promise.resolve({ width: 0, height: 0 });
  img.src = url;
  return img.decode().then(
    () => ({ width: img.naturalWidth, height: img.naturalHeight }),
    () => ({ width: img.naturalWidth, height: img.naturalHeight })
  );
}

// Pre-populate the cache with the local blob right after upload and wait for
// decode so pending and persisted turns paint the full thumbnail on frame 0.
export async function primeAttachmentCache(
  fn: FetchAttachmentFn | undefined,
  id: string,
  blob: Blob
): Promise<string | undefined> {
  if (!fn || retiredSources.has(fn) || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return undefined;
  }
  const cache = cacheFor(fn);
  const existing = getCachedImage(fn, id);
  if (existing) {
    if (!existing.width) {
      const dims = await decodeImageUrl(existing.url);
      if (cache.disposed || retiredSources.has(fn)) return undefined;
      const current = cache.entries.get(id);
      if (!current) return undefined;
      if (current.url === existing.url) {
        setCachedImage(cache, id, { url: existing.url, ...dims });
        return existing.url;
      }
      return current.url;
    }
    return existing.url;
  }
  const url = URL.createObjectURL(blob);
  const dims = await decodeImageUrl(url);
  if (cache.disposed || retiredSources.has(fn)) {
    revokeBlobUrl(url);
    return undefined;
  }
  const race = cache.entries.get(id);
  if (race) {
    revokeBlobUrl(url);
    return race.url;
  }
  setCachedImage(cache, id, { url, ...dims });
  return url;
}

export function readPrimedAttachmentUrl(fn: FetchAttachmentFn | undefined, id: string): string | undefined {
  return fn ? getCachedImage(fn, id)?.url : undefined;
}

// Compact thumbnail strip inside the message box above the textarea.
export const ComposerAttachments: React.FC<{
  items: DraftAttachment[];
  disabled?: boolean;
  onRemove: (localId: string) => void;
  onPreview: (img: LightboxImage) => void;
}> = ({ items, disabled, onRemove, onPreview }) => {
  const previewUrlsKey = items.map((i) => i.previewUrl).filter(Boolean).join('\n');
  useEffect(() => {
    const urls = previewUrlsKey ? previewUrlsKey.split('\n') : [];
    for (const u of urls) retainBlobUrl(u);
    return () => {
      for (const u of urls) releaseBlobUrl(u);
    };
  }, [previewUrlsKey]);

  if (items.length === 0) return null;
  return (
    <div className="att-strip" role="list" aria-label="Attached images">
      {items.map((item) => (
        <div key={item.localId} className="att-chip" role="listitem">
          <button
            type="button"
            className="att-thumb-btn"
            disabled={!item.previewUrl}
            onClick={() =>
              item.previewUrl &&
              onPreview({ src: item.previewUrl, name: item.name, size: item.size, mediaType: item.mediaType })
            }
            aria-label={`Preview ${item.name}`}
            title={item.name}
          >
            {item.previewUrl ? (
              <img className="att-thumb" src={item.previewUrl} alt={item.name} />
            ) : (
              <span className="att-thumb-fallback" aria-hidden="true">
                <ImageIcon />
              </span>
            )}
          </button>
          <span className="att-info">
            <span className="att-name" title={item.name}>
              {item.name}
            </span>
            <span className="att-size">{formatAttachmentSize(item.size)}</span>
          </span>
          <button
            type="button"
            className="att-rm"
            disabled={disabled}
            onClick={() => onRemove(item.localId)}
            aria-label={`Remove ${item.name}`}
            title={`Remove ${item.name}`}
          >
            <SmallCloseIcon />
          </button>
        </div>
      ))}
    </div>
  );
};

interface AttachmentThumbProps {
  attachment: Attachment;
  localSrc?: string;
  fetchAttachment?: FetchAttachmentFn;
  onOpen?: (img: LightboxImage) => void;
}

const AttachmentThumb: React.FC<AttachmentThumbProps> = ({ attachment, localSrc, fetchAttachment, onOpen }) => {
  const cachedInit = fetchAttachment ? peekCachedImage(fetchAttachment, attachment.id) : undefined;
  const initialImg: CachedImage | null = localSrc
    ? { url: localSrc, width: cachedInit?.width ?? 0, height: cachedInit?.height ?? 0 }
    : cachedInit ?? null;
  const [img, setImg] = useState<CachedImage | null>(initialImg);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let heldUrl: string | null = null;
    let cancelFetch: (() => void) | null = null;
    const adopt = (next: CachedImage | null) => {
      const nextUrl = next?.url ?? null;
      if (heldUrl !== nextUrl) {
        if (heldUrl) releaseBlobUrl(heldUrl);
        heldUrl = nextUrl;
        if (heldUrl) retainBlobUrl(heldUrl);
      }
      setImg(next);
      setFailed(false);
    };

    if (localSrc) {
      const hit = fetchAttachment ? getCachedImage(fetchAttachment, attachment.id) : undefined;
      adopt({ url: localSrc, width: hit?.width ?? 0, height: hit?.height ?? 0 });
    } else if (!fetchAttachment) {
      adopt(null);
    } else {
      const cached = getCachedImage(fetchAttachment, attachment.id);
      if (cached) {
        adopt(cached);
      } else {
        adopt(null);
        const req = acquireAttachmentFetch(fetchAttachment, attachment.id);
        cancelFetch = req.cancel;
        req.promise
          .then((entry) => {
            if (!active) return;
            adopt(entry);
          })
          .catch(() => {
            if (!active) return;
            setFailed(true);
          });
      }
    }

    return () => {
      active = false;
      cancelFetch?.();
      if (heldUrl) {
        releaseBlobUrl(heldUrl);
        heldUrl = null;
      }
    };
  }, [attachment.id, fetchAttachment, localSrc]);

  if (img) {
    return (
      <button
        type="button"
        className="m-att-btn"
        title={`${attachment.name} (${formatAttachmentSize(attachment.size)})`}
        aria-label={`View image ${attachment.name}`}
        onClick={(e) => {
          e.stopPropagation();
          onOpen?.({ src: img.url, name: attachment.name, size: attachment.size, mediaType: attachment.media_type });
        }}
      >
        <img
          className="m-att-img"
          src={img.url}
          width={img.width || undefined}
          height={img.height || undefined}
          alt={attachment.name}
          decoding="sync"
        />
      </button>
    );
  }

  if (fetchAttachment && !failed) {
    return (
      <span className="m-att-loading" role="img" aria-label={`Loading ${attachment.name}`} title={attachment.name}>
        <ImageIcon />
      </span>
    );
  }

  // Offline replay or failed fetch: keep the record visible with name and size.
  return (
    <span className="m-att-fallback" title={`${attachment.name} (${formatAttachmentSize(attachment.size)})`}>
      <ImageIcon />
      <span className="m-att-fallback-name">{attachment.name}</span>
      {attachment.size > 0 && <span className="m-att-fallback-size">{formatAttachmentSize(attachment.size)}</span>}
    </span>
  );
};

// Persisted or pending image thumbnails inside a turn's user bubble or Prompt tab.
export const TurnAttachments: React.FC<{
  attachments: Attachment[];
  localUrls?: Record<string, string>;
  fetchAttachment?: FetchAttachmentFn;
  onOpen?: (img: LightboxImage) => void;
}> = ({ attachments, localUrls, fetchAttachment, onOpen }) => {
  if (attachments.length === 0) return null;
  return (
    <div className="m-atts" role="list" aria-label="Attached images">
      {attachments.map((att, idx) => (
        <div key={`${att.id}-${idx}`} className="m-att" role="listitem">
          <AttachmentThumb
            attachment={att}
            localSrc={localUrls?.[att.id]}
            fetchAttachment={fetchAttachment}
            onOpen={onOpen}
          />
        </div>
      ))}
    </div>
  );
};

// Full-size image viewer using the cockpit's shared Dialog shell.
export const AttachmentLightbox: React.FC<{
  image: LightboxImage;
  onClose: () => void;
}> = ({ image, onClose }) => {
  useEffect(() => {
    if (!image.src) return;
    retainBlobUrl(image.src);
    return () => releaseBlobUrl(image.src);
  }, [image.src]);

  return (
    <Dialog title={image.name} onClose={onClose} className="att-lightbox">
      <div className="att-lightbox-body">
        <img className="att-lightbox-img" src={image.src} alt={image.name} />
      </div>
      {(image.size || image.mediaType) && (
        <div className="att-lightbox-meta">
          {image.mediaType ? <span>{image.mediaType}</span> : null}
          {image.mediaType && image.size ? <span className="sep">·</span> : null}
          {image.size ? <span>{formatAttachmentSize(image.size)}</span> : null}
        </div>
      )}
      <DialogActions cancel="Close" cancelFocus />
    </Dialog>
  );
};
