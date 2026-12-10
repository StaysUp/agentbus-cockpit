// Turn image attachments: uploaded raw to POST /api/v0/attachments, referenced
// by id on POST /api/v0/turns, and fetched with the bearer header from GET
// /api/v0/attachments/{id} so the token never appears in a URL.
//
// Every API name this uses is in ATTACHMENT_API, so a rename is one edit.
import type { Attachment } from '../types';

export const ATTACHMENT_API = {
  uploadPath: '/api/v0/attachments',
  itemPath: (id: string) => `/api/v0/attachments/${encodeURIComponent(id)}`,
  schema: 'TurnRequest',
  field: 'attachments',
} as const;

// Limits matching the agentbus API (api/attachments.go).
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MiB
export const MAX_TURN_ATTACHMENTS = 8;

export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];

const ALLOWED_TYPE_SET = new Set<string>(ALLOWED_IMAGE_TYPES);

const EXT_TO_TYPE = new Map<string, AllowedImageType>([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
]);

// Whether the service supports image attachments: POST /api/v0/attachments
// present in its OpenAPI description.
export function takesAttachments(openapi: unknown): boolean {
  const doc = openapi as {
    paths?: Record<string, { post?: unknown }>;
    components?: { schemas?: Record<string, { properties?: Record<string, unknown> }> };
  };
  return !!doc?.paths?.[ATTACHMENT_API.uploadPath]?.post ||
    !!doc?.components?.schemas?.[ATTACHMENT_API.schema]?.properties?.[ATTACHMENT_API.field];
}

// Parse an attachments array from GET /api/v0/turns, GET /api/v0/turns/{id} or
// a turn.started event. Unknown shapes are skipped; empty returns undefined.
export function readAttachments(v: unknown): Attachment[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const out: Attachment[] = [];
  for (const item of v) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    if (
      typeof raw.id === 'string' &&
      raw.id !== '' &&
      typeof raw.sha256 === 'string' &&
      typeof raw.media_type === 'string' &&
      raw.media_type !== ''
    ) {
      out.push({
        id: raw.id,
        sha256: raw.sha256,
        media_type: raw.media_type,
        name: typeof raw.name === 'string' && raw.name !== '' ? raw.name : 'image',
        size: typeof raw.size === 'number' && Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : 0,
      });
    }
  }
  return out.length > 0 ? out : undefined;
}

// Resolve a browser File's MIME type, falling back to its filename extension
// when the OS leaves file.type empty on drop.
export function inferImageType(file: Pick<File, 'type' | 'name'>): AllowedImageType | null {
  const mime = (file.type || '').toLowerCase().trim();
  if (ALLOWED_TYPE_SET.has(mime)) return mime as AllowedImageType;
  if (mime === '' && file.name) {
    const dot = file.name.lastIndexOf('.');
    if (dot >= 0) {
      const ext = file.name.slice(dot + 1).toLowerCase();
      return EXT_TO_TYPE.get(ext) ?? null;
    }
  }
  return null;
}

// Validate a single image file before attaching it to the composer. Returns an
// error message in plain words, or null when the file is accepted.
export function validateImageFile(file: Pick<File, 'type' | 'size' | 'name'>): string | null {
  if (!inferImageType(file)) {
    return 'Unsupported image type. Use PNG, JPEG, GIF, or WebP.';
  }
  if (file.size <= 0) {
    return 'Image file is empty.';
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return `Image is larger than ${formatAttachmentSize(MAX_ATTACHMENT_BYTES)}.`;
  }
  return null;
}

// Validate a batch of incoming files against the per-turn limit and per-file
// rules. Valid files up to the limit are returned in `accepted`; if any file
// was rejected or exceeded the limit, `error` explains why.
export function validateAttachmentList<T extends Pick<File, 'type' | 'size' | 'name'>>(
  existingCount: number,
  incoming: readonly T[]
): { accepted: T[]; error: string | null } {
  const accepted: T[] = [];
  let error: string | null = null;
  let slots = Math.max(0, MAX_TURN_ATTACHMENTS - existingCount);

  for (const file of incoming) {
    const why = validateImageFile(file);
    if (why) {
      error ??= why;
      continue;
    }
    if (slots <= 0) {
      error ??= `Up to ${MAX_TURN_ATTACHMENTS} images per message.`;
      continue;
    }
    accepted.push(file);
    slots -= 1;
  }

  return { accepted, error };
}

export interface TransferLike {
  files?: ArrayLike<File> | null;
  items?: ArrayLike<{ kind: string; type: string; getAsFile(): File | null }> | null;
}

// Pull pasted or dropped File objects from a ClipboardEvent or DragEvent
// DataTransfer without double-counting when both items and files are populated.
export function extractFilesFromTransfer(dt: TransferLike | null | undefined): File[] {
  if (!dt) return [];
  const out: File[] = [];
  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind !== 'file') continue;
      const f = item.getAsFile();
      if (f) out.push(f);
    }
  }
  if (out.length === 0 && dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i++) {
      const f = dt.files[i];
      if (f) out.push(f);
    }
  }
  return out;
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : Math.round(kb * 10) / 10} KB`;
  const mb = kb / 1024;
  return `${mb % 1 === 0 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
}
