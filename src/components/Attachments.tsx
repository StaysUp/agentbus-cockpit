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

// Per-source LRU cache of decoded Object URLs for fetched attachment bytes. Keyed on the
// fetchAttachment callback so switching sources or running isolated tests keeps
// caches separate and revokes evicted URLs cleanly.
const MAX_CACHED_URLS = 128;
const urlCache = new WeakMap<FetchAttachmentFn, Map<string, CachedImage>>();

function cacheFor(fn: FetchAttachmentFn): Map<string, CachedImage> {
  let map = urlCache.get(fn);
  if (!map) {
    map = new Map();
    urlCache.set(fn, map);
  }
  return map;
}

function getCachedImage(fn: FetchAttachmentFn, id: string): CachedImage | undefined {
  const map = urlCache.get(fn);
  if (!map) return undefined;
  const hit = map.get(id);
  if (hit !== undefined) {
    // Refresh LRU position.
    map.delete(id);
    map.set(id, hit);
  }
  return hit;
}

function setCachedImage(fn: FetchAttachmentFn, id: string, entry: CachedImage): void {
  const map = cacheFor(fn);
  const existing = map.get(id);
  if (existing && existing.url !== entry.url) {
    URL.revokeObjectURL(existing.url);
  }
  map.delete(id);
  map.set(id, entry);
  while (map.size > MAX_CACHED_URLS) {
    const oldest = map.entries().next().value as [string, CachedImage] | undefined;
    if (!oldest) break;
    map.delete(oldest[0]);
    URL.revokeObjectURL(oldest[1].url);
  }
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
  if (!fn || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined;
  const existing = getCachedImage(fn, id);
  if (existing) {
    if (!existing.width) {
      const dims = await decodeImageUrl(existing.url);
      setCachedImage(fn, id, { url: existing.url, ...dims });
    }
    return existing.url;
  }
  const url = URL.createObjectURL(blob);
  const dims = await decodeImageUrl(url);
  setCachedImage(fn, id, { url, ...dims });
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
  const cachedInit = fetchAttachment ? getCachedImage(fetchAttachment, attachment.id) : undefined;
  const initialImg: CachedImage | null = localSrc
    ? { url: localSrc, width: cachedInit?.width ?? 0, height: cachedInit?.height ?? 0 }
    : cachedInit ?? null;
  const [img, setImg] = useState<CachedImage | null>(initialImg);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (localSrc) {
      const hit = fetchAttachment ? getCachedImage(fetchAttachment, attachment.id) : undefined;
      setImg({ url: localSrc, width: hit?.width ?? 0, height: hit?.height ?? 0 });
      setFailed(false);
      return;
    }
    if (!fetchAttachment) {
      setImg(null);
      setFailed(false);
      return;
    }
    const cached = getCachedImage(fetchAttachment, attachment.id);
    if (cached) {
      setImg(cached);
      setFailed(false);
      return;
    }
    let active = true;
    const ctl = new AbortController();
    setImg(null);
    setFailed(false);
    fetchAttachment(attachment.id, ctl.signal)
      .then(async (blob) => {
        if (!active) return;
        const url = URL.createObjectURL(blob);
        const dims = await decodeImageUrl(url);
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        const entry: CachedImage = { url, ...dims };
        setCachedImage(fetchAttachment, attachment.id, entry);
        setImg(entry);
      })
      .catch(() => {
        if (!active || ctl.signal.aborted) return;
        setFailed(true);
      });
    return () => {
      active = false;
      ctl.abort();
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
      <span className="m-att-loading" role="status" aria-label={`Loading ${attachment.name}`} title={attachment.name}>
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
      {attachments.map((att) => (
        <div key={att.id} className="m-att" role="listitem">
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
}> = ({ image, onClose }) => (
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
