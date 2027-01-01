import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ListFeed, ListName } from '../data/listEvents';
import { SecretSetter, SecretStatus } from '../types';
import { PRODUCT } from '../words';
import { Button } from './Controls';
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

// setterWords is who set a secret: the key's name for a person, with the cockpit
// sign-in it was done through (the API keys page lists it), "an agent" for
// a Direct agent's turn, AgentBus for its own. A kind the cockpit does not
// know, or no setter, says nothing.
export function setterWords(by: SecretSetter | undefined): string {
  if (!by || typeof by !== 'object') return '';
  switch (by.kind) {
    case 'person':
      return `${by.key_name || 'an API key'}${by.signin ? `, sign-in ${by.signin}` : ''}`;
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
export function useRead<T>(read: () => Promise<T>): { value: T | undefined; error: string | null; reload: () => Promise<void> } {
  const [value, setValue] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const reload = useCallback(() => {
    const mine = ++seq.current;
    return read().then(
      (v) => {
        if (mine !== seq.current) return;
        setValue(v);
        setError(null);
      },
      (e: Error) => {
        if (mine === seq.current) setError(e.message);
      },
    );
  }, [read]);
  useEffect(() => {
    void reload();
    return () => {
      seq.current++;
    };
  }, [reload]);
  return { value, error, reload };
}

// useFollowedRead is useRead kept current by the stream: read again each time
// the feed says the list changed, and by no timer. One such read runs at a time;
// a change that comes meanwhile is followed by one more, so the last state wins.
export function useFollowedRead<T>(feed: ListFeed | undefined, list: ListName, read: () => Promise<T>): ReturnType<typeof useRead<T>> {
  const it = useRead(read);
  const reload = useRef(it.reload);
  reload.current = it.reload;
  const follow = feed?.follow;
  useEffect(() => {
    if (!follow) return;
    let on = true;
    let reading = false;
    let again = false;
    const heard = async () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      do {
        again = false;
        await reload.current();
      } while (on && again);
      reading = false;
    };
    const stop = follow(list, () => void heard());
    return () => {
      on = false;
      stop();
    };
  }, [follow, list]);
  return it;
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

// useSecretSave is the one way a typed value is saved: trimmed, sent once, with
// the version it replaces when one is set. One send at a time. The value clears
// whatever the answer, since it is typed once.
export interface SecretSave {
  name: string;
  // Its status in the list; absent: not set.
  status?: SecretStatus;
  put: SecretsApi['put'];
  // Both may come after the field has closed: the list is read again then too.
  onSaved: (now: SecretStatus) => void;
  // The write was refused as changed elsewhere (412): read the list again.
  onStale: () => void;
}
export function useSecretSave({ name, status, put, onSaved, onStale }: SecretSave) {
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
  const save = () => {
    const v = value.trim();
    if (!v || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setValue('');
    (status?.set ? put(name, v, status.version) : put(name, v))
      .then(onSaved, (e: Error) => {
        if (alive.current) setError(e.message);
        if (statusOf(e) === 412) onStale();
      })
      .finally(() => {
        busyRef.current = false;
        if (alive.current) setBusy(false);
      });
  };
  return { value, setValue, typed: !!value.trim(), busy, error, save };
}

// SecretField is the field that sets or replaces one: under its row in Keys, and
// under Access in the agent form when a model key is missing.
export const SecretField: React.FC<
  SecretSave & {
    label: string;
    placeholder?: string;
    // What the field is, for a screen reader, where its label's hover says it.
    help?: string;
    // Whether a value waits in it: typed and not sent, or sent and not answered.
    onPending?: (now: 'typed' | 'saving' | null) => void;
    onCancel?: () => void;
  }
> = ({ label, placeholder, help, onPending, onCancel, ...secret }) => {
  const { value, setValue, typed, busy, error, save } = useSecretSave(secret);
  const pending = busy ? 'saving' : typed ? 'typed' : null;
  const tell = useRef(onPending);
  tell.current = onPending;
  useEffect(() => {
    tell.current?.(pending);
    return () => tell.current?.(null);
  }, [pending]);
  return (
    <>
      <div className="cs-input">
        <input
          type="password"
          name={secret.name.replace('/', '-')}
          aria-label={label}
          aria-description={help}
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
        <Button kind="primary" small className="key-save" onClick={save} disabled={busy || !typed}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
        {onCancel && (
          <Button
            kind="secondary"
            small
            className="key-cancel"
            onClick={() => {
              setValue('');
              onCancel();
            }}
            disabled={busy}
          >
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
