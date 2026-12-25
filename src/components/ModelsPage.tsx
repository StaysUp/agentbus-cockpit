import React, { useEffect, useRef, useState } from 'react';
import { MODEL_KEYS, modelSecret } from '../data/modelKeys';
import { PROVIDER_NAME, PROVIDER_URL, type ProvidersApi } from '../data/providers';
import { SavedAgent, SecretStatus } from '../types';
import { formatWhen } from '../utils/format';
import { harnessName } from '../words';
import type { FootProps } from './ColumnFoot';
import { Button, Combo, FieldLabel, NewButton, Select } from './Controls';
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
// none, or adds a custom provider. Edit replaces a key.

const PREFIX = modelSecret('');
const CUSTOM = 'Custom provider';
const vendorOf = (s: SecretStatus) => s.name.slice(PREFIX.length);
const labelOf = (vendor: string) => MODEL_KEYS[vendor]?.label ?? `${vendor} API key`;
const usedBy = (vendor: string) => {
  const k = MODEL_KEYS[vendor];
  if (!k) return undefined;
  return k.harness ? `For ${harnessName(k.harness)} agents on an API key` : 'For agents on OpenRouter';
};

export const ModelsPage: React.FC<FootProps & { api: SecretsApi; agents?: SavedAgent[]; providersApi?: ProvidersApi }> = ({
  api,
  agents,
  providersApi,
  ...foot
}) => {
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
  const canNew = !!list && (free.length > 0 || !!providersApi);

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
        action={canNew && <NewButton label="New model key" className="new-model" onClick={() => setMaking(true)} />}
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
      {making && (
        <NewModelKey
          vendors={free}
          put={api.put}
          providersApi={providersApi}
          onSaved={() => saved()}
          onStale={onStale}
          onClose={() => setMaking(false)}
        />
      )}
      {removing && (
        <ConfirmDialog
          className="key-remove-ask"
          title={`Remove the ${labelOf(vendorOf(removing))}?`}
          line="Agents that use it stop at their next model call. To bring it back, set the key again."
          action="Remove"
          busyAction="Removing…"
          onConfirm={async () => {
            try {
              const vendor = vendorOf(removing);
              if (providersApi && !MODEL_KEYS[vendor]) {
                await providersApi.remove(vendor);
              } else {
                await api.remove(removing.name, removing.version ?? '');
              }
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

// NewModelKey sets the key of a vendor that has none, or creates a custom
// provider (whose key is optional, for a local provider). The value is sent
// once and the field clears, whatever the answer.
const NewModelKey: React.FC<{
  vendors: string[];
  put: SecretsApi['put'];
  providersApi?: ProvidersApi;
  onSaved: () => void;
  onStale: () => void;
  onClose: () => void;
}> = ({ vendors, put, providersApi, onSaved, onStale, onClose }) => {
  const choices = providersApi ? [CUSTOM, ...vendors] : vendors;
  const [vendor, setVendor] = useState(choices[0] ?? '');
  const [customName, setCustomName] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customModels, setCustomModels] = useState('');
  const [modelSuggestions, setModelSuggestions] = useState<string[]>([]);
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

  const isCustom = vendor === CUSTOM;
  const name = customName.trim();
  const label = customLabel.trim();
  const url = customUrl.trim();
  const key = value.trim();
  const nameBad = isCustom && !PROVIDER_NAME.test(name);
  const labelBad = isCustom && !label;
  const urlBad = isCustom && !PROVIDER_URL.test(url);
  const canSave = !busy && (isCustom ? !!providersApi && !nameBad && !labelBad && !urlBad : !!vendor && !!key);

  // The service's model list for a custom provider whose name it already
  // knows, as suggestions for the Model field. A new provider has no list
  // here yet; the model ids can still be typed.
  useEffect(() => {
    setModelSuggestions([]);
    if (!isCustom || !PROVIDER_NAME.test(name) || !providersApi?.models) return;
    let live = true;
    providersApi.models(name).then(
      (ids) => live && setModelSuggestions(ids),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [isCustom, name, providersApi]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    const models = customModels.split(/[\s,]+/).filter(Boolean);
    setBusy(true);
    setError(null);
    setValue('');
    const fail = (err: Error) => {
      if (!alive.current) return;
      setBusy(false);
      setError(err.message);
      if (statusOf(err) === 412) onStale();
    };
    if (isCustom) {
      providersApi!.put(name, {
        label,
        url,
        ...(models.length ? { models } : {}),
        ...(key ? { secret: key } : {}),
      }).then(() => alive.current && onSaved(), fail);
    } else {
      put(modelSecret(vendor), key).then(() => alive.current && onSaved(), fail);
    }
  };
  const keyVendor = isCustom ? name || 'custom' : vendor;
  return (
    <Dialog title="New model key" onClose={onClose} busy={busy} onSubmit={submit} className="agent-form model-new">
      <div className="nd-field">
        <FieldLabel name="Vendor" />
        <Select
          name="vendor"
          label="Vendor"
          value={vendor}
          disabled={busy}
          onChange={setVendor}
          options={choices.map((v) => ({ value: v, label: v === CUSTOM ? CUSTOM : labelOf(v) }))}
        />
        {isCustom && (
          <div className="pv-form">
            <label className="pv-field">
              <span className="pv-lab">Provider Name</span>
              <input
                type="text"
                name="pv-name"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
              />
              {name !== '' && nameBad && (
                <Notice kind="error" inline>
                  Small letters, digits, - and _, 1 to 64.
                </Notice>
              )}
            </label>
            <label className="pv-field">
              <span className="pv-lab">Provider Label</span>
              <input
                type="text"
                name="pv-label"
                placeholder="e.g. Ollama"
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
              />
              {labelBad && <span className="nd-note">Give it a label, such as Ollama.</span>}
            </label>
            <label className="pv-field">
              <span className="pv-lab">URL</span>
              <input
                type="text"
                name="pv-url"
                placeholder="http://localhost:11434 (OpenAI-compatible)"
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
              />
              {url !== '' && urlBad && (
                <span className="nd-note">
                  A URL, such as http://localhost:11434.
                </span>
              )}
            </label>
            <label className="pv-field">
              <span className="pv-lab">Default Model</span>
              <Combo
                name="pv-models"
                label="Model"
                value={customModels}
                disabled={busy}
                suggestions={modelSuggestions}
                multi
                onChange={(v) => setCustomModels(v)}
              />
              <span className="nd-note">The model ids an agent may name here. Empty: read from the URL.</span>
            </label>
          </div>
        )}
      </div>
      <label>
        <FieldLabel name="Key" />
        <input
          type="password"
          name={modelSecret(keyVendor).replace('/', '-')}
          aria-label={isCustom ? label || keyVendor : labelOf(vendor)}
          placeholder={MODEL_KEYS[keyVendor]?.placeholder ?? ''}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
        />
      </label>
      {error && <Notice kind="error">{error}</Notice>}
      <DialogActions>
        <Button kind="primary" type="submit" className="key-save" disabled={!canSave}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
