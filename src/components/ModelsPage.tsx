import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MODEL_KEYS, modelSecret } from '../data/modelKeys';
import { PROVIDER_NAME, PROVIDER_URL, type ProvidersApi } from '../data/providers';
import { ProviderInfo, SavedAgent, SecretStatus } from '../types';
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
const isModelKey = (vendor: string) => Object.hasOwn(MODEL_KEYS, vendor);
const modelKeyOf = (vendor: string) => (isModelKey(vendor) ? MODEL_KEYS[vendor] : undefined);
const labelOf = (vendor: string) => modelKeyOf(vendor)?.label ?? `${vendor} API key`;
const usedBy = (vendor: string) => {
  const k = modelKeyOf(vendor);
  if (!k) return undefined;
  return k.harness ? `For ${harnessName(k.harness)} agents on an API key` : 'For agents on OpenRouter';
};

interface ModelRow {
  vendor: string;
  label: string;
  secret?: SecretStatus;
  provider?: ProviderInfo;
}

export const ModelsPage: React.FC<FootProps & { api: SecretsApi; agents?: SavedAgent[]; providersApi?: ProvidersApi }> = ({
  api,
  agents,
  providersApi,
  ...foot
}) => {
  const { value: list, error, reload } = useRead(api.list);
  const readProviders = useCallback(() => (providersApi ? providersApi.list() : Promise.resolve(null)), [providersApi]);
  const { value: providers, error: providersError, reload: reloadProviders } = useRead(readProviders);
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
    reloadProviders();
  };
  const onStale = () => {
    setStale(true);
    reload();
    reloadProviders();
  };
  const keys = list?.filter((s) => s.set && s.name.startsWith(PREFIX)) ?? [];
  const rowsByVendor = new Map<string, ModelRow>();
  for (const s of keys) {
    const vendor = vendorOf(s);
    rowsByVendor.set(vendor, { vendor, label: labelOf(vendor), secret: s });
  }
  for (const p of providers ?? []) {
    const existing = rowsByVendor.get(p.name);
    rowsByVendor.set(p.name, { vendor: p.name, label: p.label, secret: existing?.secret, provider: p });
  }
  const rows = [...rowsByVendor.values()];
  const removing = rows.find((r) => modelSecret(r.vendor) === removingName);
  const free = Object.keys(MODEL_KEYS).filter((v) => !keys.some((s) => vendorOf(s) === v));
  // Custom providers are available only when the service has the route and
  // did not answer 404 (null). A failed list read is shown on its own and is
  // not mistaken for a service without providers.
  const customSupported = !!providersApi && providers !== null && (providers !== undefined || providersError !== null);
  const canNew = !!list && (free.length > 0 || customSupported);

  const main = (
    <>
      <ReadError error={error} onAgain={reload} />
      <ReadError error={providersError} onAgain={reloadProviders} />
      {stale && (
        <Notice kind="error" className="secrets-stale">
          {CHANGED_ELSEWHERE}
        </Notice>
      )}
      {list === undefined && !error && <Loading />}
      {list === null && rows.length === 0 && <p className="empty">This service keeps no model keys.</p>}
      {list && rows.length === 0 && <p className="empty">No model keys.</p>}
      {rows.length > 0 && (
        <Rows label="Models" columns={['Set', 'Set by']}>
          {rows.map(({ vendor, label, secret, provider }) => {
            const name = modelSecret(vendor);
            return (
              <Row
                key={vendor}
                data-secret={name}
                data-provider={provider?.name}
                icon={<ModelIcon />}
                name={label}
                on={info === name}
                onSelect={() => setInfo((x) => (x === name ? null : name))}
                status={secret?.unusable && <Status state="refused" reason="It cannot be used. Set it again." />}
                line={provider ? provider.url : usedBy(vendor)}
                data={[formatWhen(secret?.set_at), setterWords(secret?.set_by) || undefined]}
                actions={
                  <>
                    <RowAction act="edit" name={label} open={editing === name} onClick={() => setEditing((x) => (x === name ? null : name))} />
                    <RowAction act="remove" name={label} onClick={() => setRemoving(name)} />
                  </>
                }
              >
                {editing === name && (
                  <SecretField
                    name={name}
                    label={label}
                    placeholder={modelKeyOf(vendor)?.placeholder}
                    status={secret}
                    put={api.put}
                    onSaved={() => saved(name)}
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

  const shown = rows.find((r) => modelSecret(r.vendor) === info);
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
            <InfoPanel key={shown.vendor} title={shown.label} onClose={() => setInfo(null)}>
              <Facts
                of={[
                  ['Is', usedBy(shown.vendor)],
                  ['Used by', agents && (agents.filter((a) => keyVendorOf(a) === shown.vendor).map((a) => a.name).join(', ') || 'No agent')],
                  ['Set', formatWhen(shown.secret?.set_at)],
                  ['Set by', setterWords(shown.secret?.set_by)],
                  ['Kept as', <code>{modelSecret(shown.vendor)}</code>],
                ]}
              />
            </InfoPanel>
          )
        }
      />
      {making && (
        <NewModelKey
          vendors={free}
          showCustom={customSupported}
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
          title={`Remove the ${removing.label}?`}
          line="Agents that use it stop at their next model call. To bring it back, set the key again."
          action="Remove"
          busyAction="Removing…"
          onConfirm={async () => {
            try {
              if (providersApi && !isModelKey(removing.vendor)) {
                await providersApi.remove(removing.vendor);
              } else if (removing.secret) {
                await api.remove(removing.secret.name, removing.secret.version ?? '');
              }
            } catch (e) {
              if (statusOf(e) === 412) onStale();
              throw e;
            }
            saved(modelSecret(removing.vendor));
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
  showCustom: boolean;
  put: SecretsApi['put'];
  providersApi?: ProvidersApi;
  onSaved: () => void;
  onStale: () => void;
  onClose: () => void;
}> = ({ vendors, showCustom, put, providersApi, onSaved, onStale, onClose }) => {
  const choices = showCustom ? [CUSTOM, ...vendors] : vendors;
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

  // Model suggestions for a custom provider: read straight from the URL the
  // person is typing (<url>/v1/models) as it changes, sending the typed key
  // as a bearer token when one is given. Falls back to the service's list for
  // a provider already registered by name.
  useEffect(() => {
    setModelSuggestions([]);
    if (!isCustom) return;
    let live = true;
    if (PROVIDER_URL.test(url) && providersApi?.getProviderModels) {
      providersApi.getProviderModels(url, key || undefined).then(
        (ids) => live && setModelSuggestions(ids),
        () => undefined,
      );
    } else if (PROVIDER_NAME.test(name) && providersApi?.models) {
      providersApi.models(name).then(
        (ids) => live && setModelSuggestions(ids),
        () => undefined,
      );
    }
    return () => {
      live = false;
    };
  }, [isCustom, url, key, name, providersApi]);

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
          onChange={(next) => {
            if ((next === CUSTOM) !== (vendor === CUSTOM)) setValue('');
            setVendor(next);
          }}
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
          placeholder={modelKeyOf(keyVendor)?.placeholder ?? ''}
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
