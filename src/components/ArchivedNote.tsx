import React from 'react';
import { SessionPlace } from '../types';
import { archiveReason, ArchiveRead, removedWords } from '../data/lifecycle';

// At the end of an archived session: why it was archived, what each machine
// removed, and how it comes back. A direct one runs in the person's folder, so
// it had no copy to remove, and often no home.
export const ArchivedNote: React.FC<{
  archive: ArchiveRead;
  last?: string;
  place: SessionPlace;
  // A machine's name, by its con_ id.
  machineName: (id: string) => string;
  // A session's name, by its id.
  sessionName: (id: string) => string;
}> = ({ archive: { facts, error }, last, place, machineName, sessionName }) => {
  if (error) return <div className="note bad archived-note">{error}</div>;
  if (!facts) return null;
  const said = facts.machines.filter((m) => removedWords(m) || m.kept || m.error);
  return (
    <div className="note archived-note">
      <div>{archiveReason(facts, last, sessionName)}</div>
      {said.map((m) => (
        <div key={m.machine} data-machine={m.machine}>
          {machineName(m.machine)}: {[removedWords(m), m.kept].filter(Boolean).join('; ')}
          {m.error && <span className="note bad">{removedWords(m) || m.kept ? '; ' : ''}not removed: {m.error}</span>}
        </div>
      ))}
      {place !== 'direct' && said.length === 0 && <div>{facts.machines.length > 0 ? 'There was nothing to remove.' : 'No machine has removed its files yet.'}</div>}
      <div>{comesBack(place !== 'copy' || said.some((m) => m.kept || m.error))}</div>
    </div>
  );
};

// same: it comes back to the folder or the copy it had.
const comesBack = (same: boolean) =>
  same ? 'Unarchive it or send a message to bring it back.' : 'Unarchive it or send a message to bring it back with a fresh copy.';
