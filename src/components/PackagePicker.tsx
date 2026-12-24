import React, { useEffect, useRef, useState } from 'react';
import { FieldLabel, Select } from './Controls';
import { AgentPackage, madeFromOf, PackageSummary } from '../data/packages';
import { SavedAgent } from '../types';

// The New agent form's Package field (DESIGN_packages 6.3): "Blank" first,
// then each agent package by name, version and the first line of its
// description. Picking one reads the whole package and hands it to the form,
// which fills itself from it; the person can still change every field.
// Hidden when the service has no packages (404) or lists none.

export const PackagePicker: React.FC<{
  load: () => Promise<PackageSummary[]>;
  read: (name: string) => Promise<AgentPackage>;
  // The package the form was filled from; null for Blank.
  picked: AgentPackage | null;
  onPick: (p: AgentPackage | null) => void;
  // Told when a package read starts or settles, so the form can hold Create.
  onReading?: (reading: boolean) => void;
  disabled?: boolean;
}> = ({ load, read, picked, onPick, onReading, disabled }) => {
  const [list, setList] = useState<PackageSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  // Only the newest pick may fill the form.
  const seq = useRef(0);
  const onReadingRef = useRef(onReading);
  onReadingRef.current = onReading;

  useEffect(() => {
    let active = true;
    load().then(
      (l) => active && setList(l),
      (err: Error) => active && setError(err.message),
    );
    return () => {
      active = false;
      seq.current++;
      setReading(null);
      onReadingRef.current?.(false);
    };
  }, [load]);

  if (!error && (!list || list.length === 0)) return null;

  const choose = (name: string) => {
    if (disabled) return;
    const mine = ++seq.current;
    setError(null);
    if (!name) {
      setReading(null);
      onReadingRef.current?.(false);
      onPick(null);
      return;
    }
    setReading(name);
    onReadingRef.current?.(true);
    read(name).then(
      (p) => {
        if (mine !== seq.current) return;
        setReading(null);
        onPick(p);
        onReadingRef.current?.(false);
      },
      (err: Error) => {
        if (mine !== seq.current) return;
        setReading(null);
        onReadingRef.current?.(false);
        setError(err.message);
      },
    );
  };

  return (
    <div className="nd-field ad-package">
      <FieldLabel name="Package" />
      <Select
        name="package"
        label="Package"
        value={reading ?? picked?.package ?? ''}
        disabled={disabled}
        onChange={choose}
        options={[
          { value: '', label: 'Blank' },
          ...(list ?? []).map((p) => ({
            value: p.package,
            label: p.package,
            hint: `v${p.version}`,
            detail: p.summary || undefined,
          })),
        ]}
      />
      {(reading || error) && <span className="nd-note">{reading ? 'Loading…' : error}</span>}
    </div>
  );
};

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
