import React, { useEffect, useRef, useState } from 'react';
import { MODEL_KEYS, modelSecret } from '../data/modelKeys';
import { SavedAgent, SecretStatus } from '../types';
import { formatWhen } from '../utils/format';
import { harnessName } from '../words';
import type { FootProps } from './ColumnFoot';
import { Button, FieldLabel, NewButton, Select } from './Controls';
import { ConfirmDialog, Dialog, DialogActions } from './Dialog';
import { ModelIcon, Status } from './Icons';
import { Facts, InfoPanel } from './InfoPanel';
import { Loading, Notice } from './Notice';
import { PageFrame } from './PageFrame';
import { Row, RowAction, Rows } from './Row';
import { keyVendorOf } from './SignInDot';
import { CHANGED_ELSEWHERE, ReadError, SecretField, SecretsApi, setterWords, statusOf, useRead } from './SecretField';

// The Models page (/models): the vendors' model keys AgentBus keeps, one row
// each. A click shows who uses one. "+ New" sets one for a vendor that has
// none; Edit replaces it.

const PREFIX = modelSecret('');
const vendorOf = (s: SecretStatus) => s.name.slice(PREFIX.length);
const labelOf = (vendor: string) => MODEL_KEYS[vendor]?.label ?? `${vendor} API key`;
const usedBy = (vendor: string) => {
  const k = MODEL_KEYS[vendor];
  if (!k) return undefined;
  return k.harness ? `For ${harnessName(k.harness)} agents on an API key` : 'For agents on OpenRouter';
};

export const ModelsPage: React.FC<FootProps & { api: SecretsApi; agents?: SavedAgent[] }> = ({ api, agents, ...foot }) => {
  const { value: list, error, reload } = useRead(api.list);
  const [info, setInfo] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  // The key being removed, by name: its version is the one last read.
  const [removingName, setRemoving] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  // A write was refused as changed elsewhere (412).
  const [stale, setStale] = useState(false);
  const saved = (name?: string) => {
    setStale(false);
    // Another row's field may be open by now.
    setEditing((x) => (x === name ? null : x));
    setMaking(false);
    reload();
  };
  const onStale = () => {
    setStale(true);
    reload();
  };
  const keys = list?.filter((s) => s.set && s.name.startsWith(PREFIX)) ?? [];
  const removing = keys.find((s) => s.name === removingName);
  const free = Object.keys(MODEL_KEYS).filter((v) => !keys.some((s) => vendorOf(s) === v));

  const main = (
    <>
      <ReadError error={error} onAgain={reload} />
      {stale && (
        <Notice kind="error" className="secrets-stale">
          {CHANGED_ELSEWHERE}
        </Notice>
      )}
      {list === undefined && !error && <Loading />}
      {list === null && <p className="empty">This service keeps no model keys.</p>}
      {list && keys.length === 0 && <p className="empty">No model keys.</p>}
      {keys.length > 0 && (
        <Rows label="Models" columns={['Set', 'Set by']}>
          {keys.map((s) => {
            const vendor = vendorOf(s);
            const label = labelOf(vendor);
            return (
              <Row
                key={s.name}
                data-secret={s.name}
                icon={<ModelIcon />}
                name={label}
                on={info === s.name}
                onSelect={() => setInfo((x) => (x === s.name ? null : s.name))}
                status={s.unusable && <Status state="refused" reason="It cannot be used. Set it again." />}
                line={usedBy(vendor)}
                data={[formatWhen(s.set_at), setterWords(s.set_by) || undefined]}
                actions={
                  <>
                    <RowAction act="edit" name={label} open={editing === s.name} onClick={() => setEditing((x) => (x === s.name ? null : s.name))} />
                    <RowAction act="remove" name={label} onClick={() => setRemoving(s.name)} />
                  </>
                }
              >
                {editing === s.name && (
                  <SecretField
                    name={s.name}
                    label={label}
                    placeholder={MODEL_KEYS[vendor]?.placeholder}
                    status={s}
                    put={api.put}
                    onSaved={() => saved(s.name)}
                    onStale={onStale}
                    onCancel={() => setEditing(null)}
                  />
                )}
              </Row>
            );
          })}
        </Rows>
      )}
    </>
  );

  const shown = keys.find((s) => s.name === info);
  return (
    <>
      <PageFrame
        {...foot}
        title="Models"
        current="models"
        action={list && free.length > 0 && <NewButton label="New model key" className="new-model" onClick={() => setMaking(true)} />}
        main={main}
        side={
          shown && (
            <InfoPanel key={shown.name} title={labelOf(vendorOf(shown))} onClose={() => setInfo(null)}>
              <Facts
                of={[
                  ['Is', usedBy(vendorOf(shown))],
                  ['Used by', agents && (agents.filter((a) => keyVendorOf(a) === vendorOf(shown)).map((a) => a.name).join(', ') || 'No agent')],
                  ['Set', formatWhen(shown.set_at)],
                  ['Set by', setterWords(shown.set_by)],
                  ['Kept as', <code>{shown.name}</code>],
                ]}
              />
            </InfoPanel>
          )
        }
      />
      {making && <NewModelKey vendors={free} put={api.put} onSaved={() => saved()} onStale={onStale} onClose={() => setMaking(false)} />}
      {removing && (
        <ConfirmDialog
          className="key-remove-ask"
          title={`Remove the ${labelOf(vendorOf(removing))}?`}
          line="Agents that use it stop at their next model call. To bring it back, set the key again."
          action="Remove"
          busyAction="Removing…"
          onConfirm={async () => {
            try {
              await api.remove(removing.name, removing.version ?? '');
            } catch (e) {
              if (statusOf(e) === 412) onStale();
              throw e;
            }
            saved(removing.name);
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
};

// NewModelKey sets the key of a vendor that has none. The value is sent once
// and the field clears, whatever the answer.
const NewModelKey: React.FC<{
  vendors: string[];
  put: SecretsApi['put'];
  onSaved: () => void;
  onStale: () => void;
  onClose: () => void;
}> = ({ vendors, put, onSaved, onStale, onClose }) => {
  const [vendor, setVendor] = useState(vendors[0]);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const v = value.trim();
    if (!v || busy) return;
    setBusy(true);
    setError(null);
    setValue('');
    put(modelSecret(vendor), v).then(
      () => alive.current && onSaved(),
      (err: Error) => {
        if (!alive.current) return;
        setBusy(false);
        setError(err.message);
        if (statusOf(err) === 412) onStale();
      },
    );
  };
  return (
    <Dialog title="New model key" onClose={onClose} busy={busy} onSubmit={submit} className="agent-form model-new">
      <div className="nd-field">
        <FieldLabel name="Vendor" />
        <Select name="vendor" label="Vendor" value={vendor} disabled={busy} onChange={setVendor} options={vendors.map((v) => ({ value: v, label: labelOf(v) }))} />
      </div>
      <label>
        <FieldLabel name="Key" />
        <input
          type="password"
          name={modelSecret(vendor).replace('/', '-')}
          aria-label={labelOf(vendor)}
          placeholder={MODEL_KEYS[vendor]?.placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
        />
      </label>
      {error && <Notice kind="error">{error}</Notice>}
      <DialogActions>
        <Button kind="primary" type="submit" className="key-save" disabled={busy || !value.trim()}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
