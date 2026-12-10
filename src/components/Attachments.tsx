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

// Per-source LRU cache of Object URLs for fetched attachment bytes. Keyed on the
// fetchAttachment callback so switching sources or running isolated tests keeps
// caches separate and revokes evicted URLs cleanly.
const MAX_CACHED_URLS = 128;
const urlCache = new WeakMap<FetchAttachmentFn, Map<string, string>>();

function cacheFor(fn: FetchAttachmentFn): Map<string, string> {
  let map = urlCache.get(fn);
  if (!map) {
    map = new Map();
    urlCache.set(fn, map);
  }
  return map;
}

function getCachedUrl(fn: FetchAttachmentFn, id: string): string | undefined {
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

function setCachedUrl(fn: FetchAttachmentFn, id: string, url: string): void {
  const map = cacheFor(fn);
  const existing = map.get(id);
  if (existing && existing !== url) {
    URL.revokeObjectURL(existing);
  }
  map.delete(id);
  map.set(id, url);
  while (map.size > MAX_CACHED_URLS) {
    const oldest = map.entries().next().value as [string, string] | undefined;
    if (!oldest) break;
    map.delete(oldest[0]);
    URL.revokeObjectURL(oldest[1]);
  }
}

// Pre-populate the cache with the local blob right after upload so pending and
// persisted turns render the image immediately with no placeholder flash.
export function primeAttachmentCache(fn: FetchAttachmentFn | undefined, id: string, blob: Blob): string | undefined {
  if (!fn || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined;
  const existing = getCachedUrl(fn, id);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  setCachedUrl(fn, id, url);
  return url;
}

export function readPrimedAttachmentUrl(fn: FetchAttachmentFn | undefined, id: string): string | undefined {
  return fn ? getCachedUrl(fn, id) : undefined;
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
  const initialSrc = localSrc || (fetchAttachment ? getCachedUrl(fetchAttachment, attachment.id) : undefined) || null;
  const [src, setSrc] = useState<string | null>(initialSrc);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (localSrc) {
      setSrc(localSrc);
      setFailed(false);
      return;
    }
    if (!fetchAttachment) {
      setSrc(null);
      setFailed(false);
      return;
    }
    const cached = getCachedUrl(fetchAttachment, attachment.id);
    if (cached) {
      setSrc(cached);
      setFailed(false);
      return;
    }
    let active = true;
    const ctl = new AbortController();
    setSrc(null);
    setFailed(false);
    fetchAttachment(attachment.id, ctl.signal)
      .then((blob) => {
        if (!active) return;
        const url = URL.createObjectURL(blob);
        setCachedUrl(fetchAttachment, attachment.id, url);
        setSrc(url);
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

  if (src) {
    return (
      <button
        type="button"
        className="m-att-btn"
        title={`${attachment.name} (${formatAttachmentSize(attachment.size)})`}
        aria-label={`View image ${attachment.name}`}
        onClick={(e) => {
          e.stopPropagation();
          onOpen?.({ src, name: attachment.name, size: attachment.size, mediaType: attachment.media_type });
        }}
      >
        <img className="m-att-img" src={src} alt={attachment.name} loading="lazy" />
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
