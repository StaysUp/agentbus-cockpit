import React, { useEffect, useRef, useState } from 'react';
import { AgentPackage, madeFromOf, PackageSummary } from '../data/packages';
import { SavedAgent } from '../types';

// The package the New agent form opens on.
const FIRST = 'claude';

// The agent packages the New agent form offers (DESIGN_packages 6.3), read once load
// is there. Picking one reads the whole package and hands it to the form, which
// fills itself from it; the person can still change every field. start: whether the
// first one is picked as the list comes, unless the person picked before it came.
export function usePackages(
  load: (() => Promise<PackageSummary[]>) | undefined,
  read: ((name: string) => Promise<AgentPackage>) | undefined,
  onPick: (p: AgentPackage) => void,
  start: boolean,
) {
  // undefined until it is read.
  const [list, setList] = useState<PackageSummary[]>();
  const [error, setError] = useState<string | null>(null);
  // The one being read: Create waits for it, so the form never sends what was
  // picked before.
  const [reading, setReading] = useState<string | null>(null);
  // Only the newest pick may fill the form.
  const seq = useRef(0);

  useEffect(() => {
    let active = true;
    const before = seq.current;
    load?.().then(
      (l) => {
        if (!active) return;
        setList(l);
        const first = l.find((p) => p.package === FIRST) ?? l[0];
        if (start && first && seq.current === before) pick(first.package);
      },
      (err: Error) => {
        if (!active) return;
        setList([]);
        setError(err.message);
      },
    );
    return () => {
      active = false;
      seq.current++;
      setReading(null);
    };
    // The list is read once; start is what it was then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const pick = (name: string) => {
    const mine = ++seq.current;
    setError(null);
    setReading(name);
    if (!read) return;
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
  // Reads the list again, and changes nothing that was picked: what each package needs
  // may be met now.
  const refresh = () => {
    load?.().then(
      (l) => setList(l),
      () => undefined, // The list it has stands.
    );
  };
  return { list, error, reading, pick, refresh };
}

// MadeFrom is an agent's origin, read-only: "Made from founder v1". Nothing
// when it was made without one, as an older agent may be.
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
