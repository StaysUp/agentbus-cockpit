// What an archive does (0.7.2). On such a service it removes the session's own
// home and its workspace's copy from every machine, and each machine records
// what it removed in a files.removed. On an older one it only hides the
// session. The service's OpenAPI description says which it is.
//
// Every API name this uses is here, so a rename is one edit.
import { useEffect, useState } from 'react';
import { CockpitEvent, DataSource } from '../types';

export const ARCHIVED = 'session.archived';
export const REMOVED = 'files.removed';
export const ARCHIVE_KINDS: readonly string[] = [ARCHIVED, REMOVED];

// Whether a session is archived, as a click or a session.archived event said
// before the list does. The one rule: the last thing said holds until a list
// read begun after it was settled arrives. An event is settled at once, and
// ends what a click said of its session; a click is settled when its save
// answers, and is taken back when the save is refused.
export interface ArchiveSaid {
  key: symbol;
  sessions: readonly string[];
  archived: boolean;
  // How many list reads had begun when it was settled. Absent: being saved.
  settled?: number;
}

export function eventSaid(said: readonly ArchiveSaid[], session: string, archived: boolean, reads: number): ArchiveSaid[] {
  const rest = said.map((s) => (s.sessions.includes(session) ? { ...s, sessions: s.sessions.filter((x) => x !== session) } : s));
  return [...rest, { key: Symbol(), sessions: [session], archived, settled: reads }];
}

// What still holds once the list of the read numbered read arrived.
export function saidAfter(said: readonly ArchiveSaid[], read: number): readonly ArchiveSaid[] {
  const left = said.filter((s) => s.settled === undefined || s.settled >= read);
  return left.length === said.length ? said : left;
}

export function withSaid<T extends { id: string; archived?: boolean }>(rows: T[], said: readonly ArchiveSaid[]): T[] {
  if (said.length === 0) return rows;
  return rows.map((row) => {
    const last = said.filter((s) => s.sessions.includes(row.id)).at(-1);
    return last && last.archived !== !!row.archived ? { ...row, archived: last.archived || undefined } : row;
  });
}

// Whether an archive removes files: the description lists files.removed among
// the kinds of event the service writes.
export function archiveRemoves(openapi: unknown): boolean {
  const kind = (openapi as { components?: { schemas?: { EventFields?: { properties?: { kind?: { anyOf?: { enum?: unknown }[] } } } } } })
    ?.components?.schemas?.EventFields?.properties?.kind;
  return (Array.isArray(kind?.anyOf) ? kind.anyOf : []).some((k) => Array.isArray(k?.enum) && k.enum.includes(REMOVED));
}

// What one machine did for an archive (files.removed, its removed field).
export interface MachineRemoval {
  machine: string;
  home: boolean;
  homeBytes?: number;
  copy: boolean;
  copyBytes?: number;
  // The scratch files of a session with no folder.
  scratch: boolean;
  scratchBytes?: number;
  // Why something stayed on purpose, and why something could not be removed,
  // each in the API's words.
  kept?: string;
  error?: string;
}

export interface ArchiveFacts {
  // person (by hand) or retention (idle past the setting's days).
  why: string;
  // The session it was archived with, since that one opened it (0.7.5).
  with?: string;
  time: string;
  machines: MachineRemoval[];
}

const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);
const size = (v: unknown) => (typeof v === 'number' && v > 0 ? v : undefined);

// The archive that stands, from a session's session.archived and files.removed
// events, oldest first. null when the session was brought back since, or when
// the archive names no reason: it is from before 0.7.2 and removed nothing.
export function archiveFacts(events: readonly CockpitEvent[]): ArchiveFacts | null {
  const last = events.filter((e) => e.kind === ARCHIVED).at(-1);
  const why = text(last?.archive_why);
  if (!last || last.archived !== true || !why) return null;
  const machines: MachineRemoval[] = [];
  for (const e of events) {
    const r = e.kind === REMOVED ? (e.removed as Record<string, unknown> | undefined) : undefined;
    // A removal of an earlier archive says nothing of this one.
    if (!r || r.event !== last.id) continue;
    machines.push({
      machine: text(e.machine) ?? '',
      home: r.home === true,
      homeBytes: size(r.home_bytes),
      copy: r.copy === true,
      copyBytes: size(r.copy_bytes),
      scratch: r.scratch === true,
      scratchBytes: size(r.scratch_bytes),
      kept: text(r.kept),
      error: text(r.error),
    });
  }
  return { why, with: text(last.archived_with), time: last.time, machines };
}

const DAY_MS = 86_400_000;

// Why the session was archived, in words. last is its latest activity, which
// an archive is not: the time between is how long it was idle. nameOf gives a
// session's name.
export function archiveReason(facts: ArchiveFacts, last: string | undefined, nameOf: (session: string) => string = (id) => id): string {
  if (facts.with) return `Archived with ${nameOf(facts.with)}.`;
  if (facts.why === 'person') return 'Archived by hand.';
  if (facts.why !== 'retention') return 'Archived.';
  const days = Math.floor((Date.parse(facts.time) - Date.parse(last ?? '')) / DAY_MS);
  return days >= 1 ? `Archived after ${days} idle ${days === 1 ? 'day' : 'days'}.` : 'Archived because it was idle.';
}

// A size on disk, such as "340 MB".
export function diskSize(bytes: number): string {
  let n = bytes;
  let unit = 'B';
  for (const next of ['KB', 'MB', 'GB', 'TB']) {
    if (Math.round(n) < 1000) break;
    n /= 1000;
    unit = next;
  }
  return `${n < 10 && unit !== 'B' ? Number(n.toFixed(1)) : Math.round(n)} ${unit}`;
}

// What one machine removed, or undefined when it held nothing.
export function removedWords(m: MachineRemoval): string | undefined {
  const part = (what: string, bytes?: number) => (bytes ? `${what} (${diskSize(bytes)})` : what);
  const parts = [m.home && part('its home', m.homeBytes), m.copy && part('its copy', m.copyBytes), m.scratch && part('its scratch files', m.scratchBytes)].filter(Boolean);
  return parts.length ? `removed ${parts.join(' and ')}` : undefined;
}

// What is known of the archive of the session shown. facts is undefined until
// read; null when the archive removed nothing (archiveFacts).
export interface ArchiveRead {
  facts?: ArchiveFacts | null;
  error?: string;
}

// Reads the archive of session (null: none to read) and reads it again each
// time rev moves: a machine says what it removed when it has done it.
export function useArchive(source: DataSource, session: string | null, rev: string): ArchiveRead {
  const [read, setRead] = useState<{ session: string; got: ArchiveRead } | null>(null);
  useEffect(() => {
    if (session === null) setRead(null);
    if (session === null || !source.getArchiveEvents) return;
    let live = true;
    source.getArchiveEvents(session).then(
      (events) => live && setRead({ session, got: { facts: archiveFacts(events) } }),
      (err) => live && setRead({ session, got: { error: (err as Error).message } })
    );
    return () => {
      live = false;
    };
  }, [source, session, rev]);
  return session !== null && read?.session === session ? read.got : NOT_READ;
}
const NOT_READ: ArchiveRead = {};
