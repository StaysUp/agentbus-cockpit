import React, { useCallback, useState } from 'react';
import type { ApiKeysApi, KeyMade } from '../data/apiKeys';
import type { ListFeed } from '../data/listEvents';
import { Button } from './Controls';
import { ConfirmDialog, type ConfirmProps } from './Dialog';
import { Loading, Notice } from './Notice';
import { ReadError, useFollowedRead } from './SecretField';

// The confirm that ends a key: the one that removes a key, and the one that
// removes an agent, whose key ends with it. It reads what ends (GET
// /keys/{id}/made) and says it before Remove works, and reads it again when it
// changes. A read that failed never blocks: a key that leaked can always be
// ended.
export const EndKeyDialog: React.FC<
  ConfirmProps & {
    id: string;
    made: ApiKeysApi['made'];
    feed?: ListFeed;
    // The key is an agent's own.
    agent?: boolean;
    // Opens a turn that goes on, where its Stop is.
    onOpenTurn?: (session: string) => void;
  }
> = ({ id, made, feed, agent, onOpenTurn, line, action, ...confirm }) => {
  const read = useCallback(() => made(id), [made, id]);
  const { value, error, reload } = useFollowedRead(feed, 'ends', read);
  const [again, setAgain] = useState(false);
  const reading = again || (!value && error === null);
  const readAgain = () => {
    setAgain(true);
    void reload().then(() => setAgain(false));
  };
  return (
    <ConfirmDialog
      {...confirm}
      line={
        <>
          {line}
          {reading ? <Loading /> : <ReadError error={error && `Could not read ${value ? 'again what ends with this key, so this is from before' : 'what ends with this key'}: ${error}`} onAgain={readAgain} />}
          {value && <KeyEnds id={id} of={value} agent={agent} onOpenTurn={onOpenTurn} />}
        </>
      }
      wait={reading}
      action={!reading && error !== null ? `${action} anyway` : action}
    />
  );
};

const count = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

// What ends with key id, each thing once, and the turns that go on.
const KeyEnds: React.FC<{ id: string; of: KeyMade; agent?: boolean; onOpenTurn?: (session: string) => void }> = ({ id, of: { ends, goes_on }, agent, onOpenTurn }) => {
  const names = ends.automations;
  // What starts an automation named here goes with it.
  const ons = ends.ons.filter((on) => !on.automation || !names.includes(on.automation));
  const others = [
    ...ends.keys.map((k) => `key ${k.name}, ${k.id}`),
    // The one that is removed is in the title.
    ...ends.agents.filter((a) => a.key_id !== id).map((a) => `agent ${a.name}`),
    ...(ons.length ? [count(ons.length, 'schedule or watch', 'schedules or watches')] : []),
  ];
  const turns = goes_on.turns;
  return (
    <>
      {names.length > 0 && <Notice kind="warn">{`This stops ${count(names.length, 'automation', 'automations')}: ${names.join(', ')}.`}</Notice>}
      <div className="kvs key-ends">
        {(others.length > 0 || names.length === 0) && (
          <>
            <span>Ends</span>
            <span>{others.join('; ') || 'Nothing below it.'}</span>
          </>
        )}
        {ends.signins > 0 && (
          <>
            <span>Signs out</span>
            <span>{count(ends.signins, 'browser', 'browsers')}</span>
          </>
        )}
        {/* The service names a turn by the person's key it came from, never by
            an agent's: that none is listed says nothing of an agent's. */}
        {(turns.length > 0 || !agent) && (
          <>
            <span>Goes on</span>
            <span className="key-goes-on">
              {turns.length === 0
                ? 'No turn it asked for is running or waiting.'
                : turns.map((t, i) => (
                    <React.Fragment key={t.id}>
                      {i > 0 && '; '}
                      {onOpenTurn ? (
                        <Button kind="link" className="key-open-turn" onClick={() => onOpenTurn(t.session)}>
                          {t.id}
                        </Button>
                      ) : (
                        <code>{t.id}</code>
                      )}{' '}
                      ({t.state})
                    </React.Fragment>
                  ))}
              {turns.length > 0 && onOpenTurn && '. Open one to stop it.'}
            </span>
          </>
        )}
      </div>
    </>
  );
};
