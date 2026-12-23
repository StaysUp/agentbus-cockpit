import React from 'react';
import { archiveReason, ArchiveRead, removedWords } from '../data/lifecycle';

// At the end of an archived session: why it was archived, what each machine
// removed, and how it comes back. direct: it runs in the person's folder, so
// it had no copy to remove, and often no home.
export const ArchivedNote: React.FC<{
  archive: ArchiveRead;
  last?: string;
  direct: boolean;
  // A machine's name, by its con_ id.
  machineName: (id: string) => string;
}> = ({ archive: { facts, error }, last, direct, machineName }) => {
  if (error) return <div className="note bad archived-note">{error}</div>;
  if (!facts) return null;
  const said = facts.machines.filter((m) => removedWords(m) || m.kept || m.error);
  return (
    <div className="note archived-note">
      <div>{archiveReason(facts, last)}</div>
      {said.map((m) => (
        <div key={m.machine} data-machine={m.machine}>
          {machineName(m.machine)}: {[removedWords(m), m.kept].filter(Boolean).join('; ')}
          {m.error && <span className="note bad">{removedWords(m) || m.kept ? '; ' : ''}not removed: {m.error}</span>}
        </div>
      ))}
      {!direct && said.length === 0 && <div>{facts.machines.length > 0 ? 'There was nothing to remove.' : 'No machine has removed its files yet.'}</div>}
      <div>{comesBack(direct || said.some((m) => m.kept || m.error))}</div>
    </div>
  );
};

// same: it comes back to the folder or the copy it had.
const comesBack = (same: boolean) =>
  same ? 'Unarchive it or send a message to bring it back.' : 'Unarchive it or send a message to bring it back with a fresh copy.';
