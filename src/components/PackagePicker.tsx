import React, { useEffect, useRef, useState } from 'react';
import { AgentPackage, madeFromOf, PackageSummary } from '../data/packages';
import { SavedAgent } from '../types';

// The agent packages the New agent form's From offers (DESIGN_packages 6.3),
// after the harnesses. Picking one reads the whole package and hands it to the
// form, which fills itself from it; the person can still change every field.
// None when the service has no packages (404) or lists none.
export function usePackages(
  load: (() => Promise<PackageSummary[]>) | undefined,
  read: ((name: string) => Promise<AgentPackage>) | undefined,
  onPick: (p: AgentPackage) => void,
) {
  const [list, setList] = useState<PackageSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The one being read: Create waits for it, so the form never sends what was
  // picked before.
  const [reading, setReading] = useState<string | null>(null);
  // Only the newest pick may fill the form.
  const seq = useRef(0);

  useEffect(() => {
    let active = true;
    load?.().then(
      (l) => active && setList(l),
      (err: Error) => active && setError(err.message),
    );
    return () => {
      active = false;
      seq.current++;
      setReading(null);
    };
  }, [load]);

  // null drops a read on its way.
  const pick = (name: string | null) => {
    const mine = ++seq.current;
    setError(null);
    setReading(name);
    if (!name || !read) return;
    read(name).then(
      (p) => {
        if (mine !== seq.current) return;
        setReading(null);
        onPick(p);
      },
      (err: Error) => {
        if (mine !== seq.current) return;
        setReading(null);
        setError(err.message);
      },
    );
  };
  return { list, error, reading, pick };
}

// MadeFrom is an agent's origin, read-only: "Made from founder v1". Nothing
// when the agent was made without a package.
export const MadeFrom: React.FC<{ agent: SavedAgent }> = ({ agent }) => {
  const from = madeFromOf(agent);
  if (!from) return null;
  return (
    <span className="nd-note ad-from">
      Made from {from.package}
      {Number.isFinite(from.version) ? ` v${from.version}` : ''}
    </span>
  );
};
