import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SecretSetter, SecretStatus } from '../types';
import { PRODUCT } from '../words';
import { Button, SaveReset } from './Controls';
import { Notice } from './Notice';

// A secret AgentBus keeps, such as a vendor's model key (model/<vendor>) or an
// integration's token (integration/github), as the pages that own one show it.
// AgentBus adds it to the calls that need it; no runner or agent holds it.
//
// A value is typed into a password field, sent once, and the field clears: the
// page never holds it after sending, and AgentBus never sends it back.

// What those pages need: the list (null: a service that keeps none), and the
// writes. A write the API refuses throws its words, with its status.
export interface SecretsApi {
  list: () => Promise<SecretStatus[] | null>;
  put: (name: string, value: string, version?: string) => Promise<SecretStatus>;
  remove: (name: string, version: string) => Promise<void>;
}

// A refusal's status, when the API gave one.
export const statusOf = (e: unknown) => (e as { status?: number } | null)?.status;

export const CHANGED_ELSEWHERE = 'It changed elsewhere. The list was read again.';

// setterWords is who set a secret: the key's name for a person, "an agent" for
// a Direct agent's turn, AgentBus for its own. A kind the cockpit does not
// know, or no setter, says nothing.
export function setterWords(by: SecretSetter | undefined): string {
  if (!by || typeof by !== 'object') return '';
  switch (by.kind) {
    case 'person':
      return by.key_name || 'an API key';
    case 'agent':
      return 'an agent';
    case 'agentbus':
      return PRODUCT;
  }
  return '';
}

// useRead reads a list when its page opens and again when asked. Only the
// newest read may land, and nothing after the page is left. A failed read
// keeps the list on screen and says why.
export function useRead<T>(read: () => Promise<T>): { value: T | undefined; error: string | null; reload: () => void } {
  const [value, setValue] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const reload = useCallback(() => {
    const mine = ++seq.current;
    read().then(
      (v) => {
        if (mine !== seq.current) return;
        setValue(v);
        setError(null);
      },
      (e: Error) => mine === seq.current && setError(e.message),
    );
  }, [read]);
  useEffect(() => {
    reload();
    return () => {
      seq.current++;
    };
  }, [reload]);
  return { value, error, reload };
}

// ReadError is a list that could not be read, in the API's words.
export const ReadError: React.FC<{ error: string | null; onAgain: () => void }> = ({ error, onAgain }) =>
  error === null ? null : (
    <Notice kind="error">
      {error}{' '}
      <Button kind="link" onClick={onAgain}>
        Read again
      </Button>
    </Notice>
  );

// SecretField is the field that sets or replaces one, under its row.
export const SecretField: React.FC<{
  name: string;
  label: string;
  placeholder?: string;
  // Its status in the list; absent: not set.
  status?: SecretStatus;
  put: SecretsApi['put'];
  // Both may come after the field has closed: the list is read again then too.
  onSaved: () => void;
  // The write was refused as changed elsewhere (412): read the list again.
  onStale: () => void;
  onCancel?: () => void;
  children?: React.ReactNode;
}> = ({ name, label, placeholder, status, put, onSaved, onStale, onCancel, children }) => {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // One send at a time. The field clears whatever the answer: a value is
  // typed once.
  const save = () => {
    const v = value.trim();
    if (!v || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setValue('');
    put(name, v, status?.set ? status.version : undefined)
      .then(
        onSaved,
        (e: Error) => {
          if (alive.current) setError(e.message);
          if (statusOf(e) === 412) onStale();
        },
      )
      .finally(() => {
        busyRef.current = false;
        if (alive.current) setBusy(false);
      });
  };
  return (
    <>
      <div className="cs-input">
        <input
          type="password"
          name={name.replace('/', '-')}
          aria-label={label}
          placeholder={placeholder || label}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              save();
            }
          }}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
        />
        <SaveReset dirty={!!value.trim()} saving={busy} onSave={save} onReset={() => setValue('')} small saveClassName="key-save" resetClassName="key-reset" />
        {children}
        {onCancel && (
          <Button kind="secondary" small className="key-cancel" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
      {error && (
        <Notice kind="error" className="cs-why">
          {error}
        </Notice>
      )}
    </>
  );
};
