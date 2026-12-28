import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  actsAs,
  alsoMayNot,
  ApiKey,
  ApiKeysApi,
  CostRow,
  endsMe,
  FormLines,
  hasSwitches,
  isStale,
  KeyMade,
  KeyNode,
  keyTree,
  MadeKey,
  mayDo,
  Narrow,
  NARROWS,
  offExcept,
  policyParts,
  policyText,
  policyWords,
  writtenPolicy,
  KEY_ID,
} from '../data/apiKeys';
import { setLeaveGuard } from '../page';
import { formatWhen } from '../utils/format';
import type { FootProps } from './ColumnFoot';
import { Cost } from './Cost';
import { Button, FieldLabel, NewButton, SaveReset, Seg, Switch } from './Controls';
import { ConfirmDialog, Dialog, DialogActions } from './Dialog';
import { AgentIcon, CopyButton, KeyIcon, SignInIcon, Status } from './Icons';
import { Facts, InfoPanel } from './InfoPanel';
import { Loading, Notice, WithCode } from './Notice';
import { PageFrame } from './PageFrame';
import { Row, RowAction, Rows } from './Row';
import { ReadError } from './SecretField';

// The API keys page (/keys): AgentBus's own keys, one row each, each under the
// key that made it. The person's keys, the cockpit's sign-ins and each agent's
// own key read apart by their icon. A click shows a key's detail. Its lines change in place (PATCH, with
// the version read); "+ New" makes a key by name, its lines optional; Remove
// first shows what a revoke would end. An agent's own key has no Remove, since
// that ends the agent: the agent is what is removed. Shown only by a service whose keys hold
// lines.

const WEEK_MS = 7 * 86_400_000;

// What a key is: its icon, and its word.
function kindOf(k: ApiKey): [React.FC, string] {
  if (k.agent) return [AgentIcon, "An agent's key"];
  if (k.signin) return [SignInIcon, 'A cockpit sign-in'];
  return [KeyIcon, k.made_by ? 'An API key' : 'The root key'];
}

// Agents' names by id: an agent's key is named "agent <id>" by the service.
export type AgentNames = (id: string) => string | undefined;
const keyName = (k: ApiKey, agents?: AgentNames) => (k.agent ? `agent ${agents?.(k.agent) ?? k.agent}` : k.name);

// A key by its name and id, when the list has it; else its id.
const named = (id: string, all: ApiKey[]) => {
  const k = all.find((x) => x.id === id);
  return k ? `${k.name}, ${k.id}` : id;
};

// Why calls are not counted in full (GET /api/v0/costs, not_counted).
const WHY: Record<string, string> = { no_price: 'no known price', no_usage: 'no usage in the reply', partial: 'priced in part' };

// Which of the week's calls are not counted in full, by model and why, for the
// cost's hover text and the right pane. An unknown cost is said, never $0.
const missedWords = (r: CostRow) =>
  r.not_counted_calls > 0
    ? `${r.not_counted_calls} of ${r.calls} not counted in full: ${(r.not_counted ?? []).map((n) => `${n.calls} ${n.model ? `${n.model} ` : ''}(${WHY[n.why] ?? n.why})`).join(', ')}`
    : r.cost_complete
      ? undefined
      : 'The record lost some events.';

const WeekCost: React.FC<{ row?: CostRow }> = ({ row }) =>
  !row || row.calls === 0 ? (
    <span className="dim">—</span>
  ) : (
    <span title={missedWords(row)}>{row.cost_usd === null ? 'not known' : <Cost usd={row.cost_usd} complete={row.cost_complete} />}</span>
  );

// LinesField is the one editor of a key's lines: their JSON, and under it what
// they come to in words, or why they are no lines yet. The API keys page, the New
// API key form and the agent form all type lines here; each saves them its way.
// bare: the field around it has the label.
export const LinesField: React.FC<{ text: string; onText: (text: string) => void; optional?: boolean; bare?: boolean; more?: string; disabled?: boolean }> = ({
  text,
  onText,
  optional,
  bare,
  more,
  disabled,
}) => {
  const read = writtenPolicy(text);
  return (
    <label>
      {!bare && <FieldLabel name="Its own lines" optional={optional} />}
      <textarea name="lines" rows={7} aria-label={bare ? 'Its own lines' : undefined} value={text} onChange={(e) => onText(e.target.value)} spellCheck={false} disabled={disabled} />
      <span className="nd-note">{'why' in read ? read.why : [...policyWords(read.policy), more].filter(Boolean).join(' ')}</span>
    </label>
  );
};

// Change a key's lines: the editor holds the key's own lines as JSON. Save
// sends them with the version read. A 409 keeps what was typed and shows the
// service's words and the lines now in force. What was typed and not saved is
// held in drafts, so an editor that closes loses nothing.
export type LineDrafts = Map<string, { base: ApiKey; text: string }>;
export const LinesEditor: React.FC<{ k: ApiKey; api: Pick<ApiKeysApi, 'update' | 'list'>; onSaved: (k: ApiKey) => void; drafts?: LineDrafts }> = ({ k, api, onSaved, drafts }) => {
  const [base, setBase] = useState(() => drafts?.get(k.id)?.base ?? k);
  const [text, setText] = useState(() => drafts?.get(k.id)?.text ?? policyText(k.policy));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  // A 409: the lines in force now, and the version they are at.
  const [stale, setStale] = useState<ApiKey | null>(null);
  // A key read again, with nothing typed, is taken as it is.
  const dirty = text !== policyText(base.policy);
  useEffect(() => {
    if (!dirty && k.version !== base.version) {
      setBase(k);
      setText(policyText(k.policy));
    }
  }, [k, dirty, base.version]);
  useEffect(() => {
    if (dirty) drafts?.set(k.id, { base, text });
    else drafts?.delete(k.id);
  }, [drafts, k.id, dirty, base, text]);
  const read = writtenPolicy(text);
  const save = async () => {
    if (!('policy' in read) || saving) return;
    setSaving(true);
    setError(null);
    setWarnings([]);
    try {
      const now = await api.update(base.id, stale?.version ?? base.version ?? 1, read.policy);
      drafts?.delete(base.id);
      setStale(null);
      setBase(now);
      setText(policyText(now.policy));
      setWarnings(now.warnings ?? []);
      onSaved(now);
    } catch (e) {
      if (isStale(e)) {
        setError(e.stale.words);
        // The lines in force now, beside what was typed, which stays.
        const all = await api.list().catch(() => null);
        setStale(all?.find((x) => x.id === base.id) ?? { ...base, version: e.stale.version, policy: undefined });
      } else setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="key-edit">
      <LinesField text={text} onText={setText} disabled={saving} />
      {error && (
        <Notice kind="error" className="key-refused">
          <WithCode text={error} />
        </Notice>
      )}
      {stale && (
        <Notice kind="warn" className="key-stale">
          Its lines now, version {stale.version}: {stale.policy ? policyWords(stale.policy).join(' ') : 'not read.'} What you typed is kept. Save sends it in their place.
        </Notice>
      )}
      {warnings.length > 0 && (
        <Notice kind="warn" className="key-warnings">
          {warnings.join(' ')}
        </Notice>
      )}
      <SaveReset
        dirty={dirty || !!stale}
        saving={saving}
        canSave={'policy' in read}
        small
        hideCleanSave
        onSave={() => void save()}
        onReset={() => {
          const at = stale ?? base;
          setBase(at);
          setText(policyText(at.policy));
          setStale(null);
          setError(null);
        }}
        saveClassName="key-save"
      />
    </div>
  );
};

// The keys in the tree's order, each with how deep it is.
const flat = (nodes: KeyNode[], depth = 0): { k: ApiKey; depth: number }[] => nodes.flatMap((n) => [{ k: n.k, depth }, ...flat(n.below, depth + 1)]);

const TAG = 'This cockpit';

const keyInHash = () => KEY_ID.exec(window.location.hash)?.[0] ?? null;
export const notListed = (id: string) => `The key ${id} is not in the list: it was revoked, or your key may not read it.`;

export const ApiKeysPage: React.FC<
  FootProps & {
    api: ApiKeysApi;
    // Whether this service's keys hold lines: undefined until it says, and
    // false shows no list.
    offered?: boolean;
    // Opens a session in the cockpit, where a turn's Stop is.
    onOpenTurn?: (session: string) => void;
    agents?: AgentNames;
    drafts?: LineDrafts;
    // Opens an agent on the Agents page, the one place it is removed.
    onOpenAgent?: (id: string) => void;
  }
> = ({ api, offered, onOpenTurn, agents, drafts: held, onOpenAgent, ...foot }) => {
  const [own] = useState<LineDrafts>(() => new Map());
  const drafts = held ?? own;
  const [list, setList] = useState<ApiKey[] | null>(null);
  const [me, setMe] = useState<ApiKey | null>(null);
  const [costs, setCosts] = useState<Map<string, CostRow>>(() => new Map());
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  // The keys whose lines are open: one with lines not saved opens with them.
  const [editing, setEditing] = useState<ReadonlySet<string>>(() => new Set(drafts.keys()));
  // The key the address names (/keys#key_…) is shown when the page opens on it.
  // The address follows what is picked, and the page follows the address.
  const [asked, setAsked] = useState(keyInHash);
  const [info, setInfo] = useState(asked);
  const pick = useCallback((id: string | null) => {
    setAsked(null);
    setInfo(id);
    const hash = id ? `#${id}` : '';
    if (window.location.hash !== hash) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
  }, []);
  useEffect(() => {
    const onHash = () => {
      const id = keyInHash();
      setAsked(id);
      setInfo(id);
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, []);
  const [making, setMaking] = useState(false);
  // Only the newest read is kept.
  const seq = useRef(0);
  // A 401 to it ends the sign-in: the connect screen says so.
  const reload = useCallback(() => {
    const mine = ++seq.current;
    setError(null);
    api.list().then(
      (l) => mine === seq.current && setList(l),
      (e: Error) => mine === seq.current && setError(e.message),
    );
    api.me().then(
      (k) => mine === seq.current && setMe(k),
      () => mine === seq.current && setMe(null),
    );
    // Costs are an extra: a failure shows none.
    if (api.costs) {
      const from = new Date(Date.now() - WEEK_MS).toISOString().replace(/\.\d+Z$/, 'Z');
      Promise.all([api.costs('acting_key', from), api.costs('starting_key', from)]).then(
        ([acting, starting]) => {
          if (mine !== seq.current) return;
          const m = new Map<string, CostRow>();
          // An agent's key acts; the person's keys start work.
          for (const r of starting) if (r.id) m.set(r.id, r);
          for (const r of acting) if (r.id) m.set(r.id, r);
          setCosts(m);
        },
        () => undefined,
      );
    }
  }, [api]);
  useEffect(() => {
    if (offered) reload();
    return () => {
      seq.current++;
    };
  }, [reload, offered]);

  const shown = list?.find((k) => k.id === info);
  useEffect(() => {
    if (!asked || !list) return;
    if (list.some((k) => k.id === asked)) {
      document.querySelector(`[data-key="${asked}"]`)?.scrollIntoView?.({ block: 'center' });
      setAsked(null);
    }
  }, [asked, list]);
  // A picked key that has since left the list is closed and cleared from the
  // address; one asked for in the address stays there for notListed.
  useEffect(() => {
    if (!asked && info && list && !shown) pick(null);
  }, [asked, info, list, shown, pick]);

  const main = offered === false ? (
    <p className="empty">This service's keys cannot be changed here.</p>
  ) : (
    <>
      <ReadError error={error} onAgain={reload} />
      {!list && !error && <Loading />}
      {list?.length === 0 && <p className="empty">No API keys.</p>}
      {asked && list && !list.some((k) => k.id === asked) && <Notice kind="warn">{notListed(asked)}</Notice>}
      {!!list?.length && (
        <Rows label="API keys" columns={['May', 'May not', 'Cost, 7 days', 'Calls, 7 days', 'Last used']}>
          {flat(keyTree(list)).map(({ k, depth }) => {
            const [Icon, kind] = kindOf(k);
            const name = keyName(k, agents);
            const lines = policyParts(k.policy);
            const cost = costs.get(k.id);
            // The key this cockpit calls with, or the one its sign-in holds.
            const mine = !!me && (me.id === k.id || (me.signin && me.made_by === k.id));
            return (
              <Row
                key={k.id}
                data-key={k.id}
                depth={depth}
                icon={
                  <span role="img" title={kind} aria-label={kind}>
                    <Icon />
                  </span>
                }
                name={name}
                on={info === k.id}
                onSelect={() => pick(info === k.id ? null : k.id)}
                status={!k.policy && !k.signin && <Status state="refused" reason="Its lines cannot be read, so it allows nothing." />}
                line={mine ? TAG : undefined}
                data={[
                  k.signin ? undefined : k.policy ? lines.allow : 'nothing',
                  lines.forbid,
                  cost && <WeekCost row={cost} />,
                  cost?.calls || undefined,
                  formatWhen(k.last_used) || undefined,
                ]}
                actions={
                  <>
                    {!k.signin && <RowAction act="edit" name={name} open={editing.has(k.id)} onClick={() => setEditing((x) => (x.has(k.id) ? new Set([...x].filter((id) => id !== k.id)) : new Set([...x, k.id])))} />}
                    {!k.agent && <RowAction act="remove" name={name} onClick={() => setRevoking(k)} />}
                  </>
                }
              >
                {editing.has(k.id) && <LinesEditor k={k} api={api} onSaved={reload} drafts={drafts} />}
              </Row>
            );
          })}
        </Rows>
      )}
    </>
  );
  return (
    <>
      <PageFrame
        {...foot}
        title="API keys"
        current="keys"
        action={offered !== false && <NewButton label="New API key" className="new-key" onClick={() => setMaking(true)} />}
        main={main}
        side={
          shown && (
            <InfoPanel key={shown.id} title={keyName(shown, agents)} onClose={() => pick(null)}>
              <KeyFacts k={shown} all={list!} cost={costs.get(shown.id)} agents={agents} onOpenAgent={onOpenAgent} />
            </InfoPanel>
          )
        }
      />
      {revoking && list && (
        <RevokeDialog k={revoking} name={keyName(revoking, agents)} me={me} api={api} onOpenTurn={onOpenTurn} onDone={reload} onClose={() => setRevoking(null)} />
      )}
      {making && <NewKeyDialog api={api} onSent={reload} onClose={() => setMaking(false)} />}
    </>
  );
};

// A key's detail: its lines in words, what it made, its dates and its cost.
const KeyFacts: React.FC<{ k: ApiKey; all: ApiKey[]; cost?: CostRow; agents?: AgentNames; onOpenAgent?: (id: string) => void }> = ({ k, all, cost, agents, onOpenAgent }) => {
  const up = k.inherits ?? (k.made_by ? [k.made_by] : []);
  const made = all.filter((x) => x.made_by === k.id);
  return (
    <Facts
      of={[
        ['Is', k.agent ? `${kindOf(k)[1]}. It has no value to copy.` : k.signin ? `${kindOf(k)[1]}. It has no lines: change those of the key above it.` : kindOf(k)[1]],
        ['Its lines', !k.signin && policyWords(k.policy).map((w) => <div key={w}>{w}</div>)],
        ['Under', up.map((id) => <div key={id}>{named(id, all)}</div>)],
        ['It made', made.map((x) => <div key={x.id}>{x.agent ? keyName(x, agents) : `${x.name}, ${x.id}`}</div>)],
        ['Made', formatWhen(k.created)],
        ['Last used', formatWhen(k.last_used)],
        ['Cost, 7 days', cost && <WeekCost row={cost} />],
        ['Calls, 7 days', cost?.calls],
        ['Its calls', cost && cost.calls > 0 && missedWords(cost)],
        ['Ends', k.agent && <EndsWith agent={k.agent} name={agents?.(k.agent)} onOpen={onOpenAgent} />],
        [
          'Id',
          <>
            <code>{k.id}</code> <CopyButton text={k.id} />
          </>,
        ],
      ]}
    />
  );
};

// An agent's key has no value, so it cannot leak: it ends with its agent, and
// the agent is removed on the Agents page alone. A tool's own key, such as
// claude's, is for turns that name the tool and no saved agent.
const EndsWith: React.FC<{ agent: string; name?: string; onOpen?: (id: string) => void }> = ({ agent, name, onOpen }) =>
  !name && !agent.startsWith('a_') ? (
    <>With the key above it. Turns that name {agent} and no saved agent use it.</>
  ) : onOpen ? (
    <>
      With its agent:{' '}
      <Button kind="link" className="key-open-agent" onClick={() => onOpen(agent)}>
        {name ?? agent}
      </Button>
    </>
  ) : (
    <>With its agent, {name ?? agent}.</>
  );

// Revoke asks once, after it has read what would end (GET /keys/{id}/made):
// the keys and agents below it, from their next use, and apart from that the
// turns that go on, each with a link to where Stop is.
export const RevokeDialog: React.FC<{
  k: ApiKey;
  // What the key is called on screen.
  name?: string;
  me: ApiKey | null;
  api: Pick<ApiKeysApi, 'made' | 'revoke'>;
  onOpenTurn?: (session: string) => void;
  onDone: () => void;
  onClose: () => void;
}> = ({ k, name, me, api, onOpenTurn, onDone, onClose }) => {
  const [made, setMade] = useState<KeyMade | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.made(k.id).then(
      (m) => live && setMade(m),
      (e: Error) => live && setReadError(e.message),
    );
    return () => {
      live = false;
    };
  }, [api, k.id]);
  const keys = made?.ends.keys ?? [];
  const agents = made?.ends.agents ?? [];
  const turns = made?.goes_on.turns ?? [];
  const line = (
    <>
      <p>
        It stops working now, with every key below it.
      </p>
      <p>This cannot be undone: make a new key instead.</p>
      {!made && !readError && <Loading />}
      {readError && <Notice kind="error">{readError}</Notice>}
      {made && (
        <div className="kvs key-ends">
          <span>Ends</span>
          <span>
            {keys.length + agents.length === 0
              ? 'Nothing below it.'
              : [...keys.map((x) => `key ${x.name}, ${x.id}`), ...agents.map((a) => `agent ${a.name}`)].join('; ')}
            {made.ends.ons.length ? `; ${made.ends.ons.length} on${made.ends.ons.length === 1 ? '' : 's'}` : ''}
          </span>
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
            {turns.length > 0 && '. Open one to stop it.'}
          </span>
        </div>
      )}
    </>
  );
  return (
    <ConfirmDialog
      className="key-revoke-ask"
      title={`Remove ${name ?? k.name}?`}
      line={line}
      warn={endsMe(k, me) ? <WithCode text={`This cockpit is signed in with ${me?.id === k.id ? 'this key' : 'a key below it'}. Removing it signs you out here. Run \`agentbus open\` for a new sign-in link.`} /> : undefined}
      action="Remove"
      busyAction="Removing…"
      onConfirm={async () => {
        try {
          await api.revoke(k.id);
        } finally {
          // Read after a failure too: another may have revoked it first.
          onDone();
        }
      }}
      onClose={onClose}
    />
  );
};

// How long a make may go unanswered before the person may leave it.
const SLOW_MS = 15_000;

// NewKeyDialog asks for a name, and lines if wanted, and shows what the new key
// inherits: the key this cockpit acts with. Then it shows the key, once.
//
// From Make until Done, nothing takes it off the screen: a move to another
// page, Back included, is held, and
// closing or reloading the tab asks first. A make not answered in SLOW_MS
// lets go: the person is told a key may have been made, and may leave.
export const NewKeyDialog: React.FC<{ api: ApiKeysApi; onSent: () => void; onClose: () => void }> = ({ api, onSent, onClose }) => {
  const [name, setName] = useState('');
  const [withLines, setWithLines] = useState(false);
  const [text, setText] = useState('{\n  "forbid": []\n}');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [above, setAbove] = useState<ApiKey | null>(null);
  // The key's value is held here and nowhere else, until this closes.
  const [made, setMade] = useState<MadeKey | null>(null);
  const [held, setHeld] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(t);
      setSlow(false);
    };
  }, [busy]);
  const waiting = busy && !slow;
  const holding = waiting || !!made;
  useEffect(() => {
    if (!holding) return;
    setLeaveGuard(() => setHeld(true));
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      setLeaveGuard(null);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [holding]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    // What it inherits: the key this cockpit acts with, a sign-in's above it.
    Promise.all([api.me(), api.list()]).then(
      ([me, all]) => {
        if (!alive.current) return;
        setAbove(me.signin && me.made_by ? all.find((x) => x.id === me.made_by) ?? me : me);
      },
      () => undefined,
    );
    return () => {
      alive.current = false;
    };
  }, [api]);

  const read = withLines ? writtenPolicy(text) : null;
  const ready = !!name.trim() && (!read || 'policy' in read);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setHeld(false);
    api
      .create({ name: name.trim(), ...(read && 'policy' in read ? { policy: read.policy } : {}) })
      .then(
        (m) => alive.current && setMade(m),
        (err: Error) => alive.current && setError(err.message),
      )
      .finally(() => {
        busyRef.current = false;
        // Read after a failure too: a reply that was lost may have made one.
        onSent();
        if (alive.current) setBusy(false);
      });
  };

  const leave = () => {
    if (busy) onSent();
    onClose();
  };

  if (made)
    return (
      // Only Done closes it: a stray click or Esc would lose the key.
      <Dialog title="API key made" onClose={() => undefined} className="agent-form key-made">
        <div className="nd-field">
          <FieldLabel name={made.name} />
          <div>
            <code className="cs-code key-value">{made.key}</code> <CopyButton text={made.key} />
          </div>
          <span className="nd-note">Copy it now. It is shown this once, and AgentBus keeps no copy.</span>
        </div>
        <span className="nd-note key-policy">{policyWords(made.policy).join(' ')}</span>
        {made.warnings && made.warnings.length > 0 && (
          <Notice kind="warn" className="key-warnings">
            {made.warnings.join(' ')}
          </Notice>
        )}
        {held && (
          <Notice kind="warn" className="key-held">
            The page stayed open so this key is not lost. Copy it, then press Done.
          </Notice>
        )}
        <DialogActions cancel={false}>
          <Button kind="primary" className="key-done" onClick={onClose}>
            Done
          </Button>
        </DialogActions>
      </Dialog>
    );

  return (
    <Dialog title="New API key" onClose={leave} busy={waiting} onSubmit={submit} className="agent-form key-new">
      <label>
        <FieldLabel name="Name" />
        <input type="text" name="key-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="deploy script" maxLength={64} autoComplete="off" autoFocus disabled={busy} />
      </label>
      <div className="nd-field key-inherits">
        <FieldLabel name="It inherits" />
        {above ? (
          <span className="nd-note">
            What {above.name}, {above.id}, may do. {policyWords(above.policy).join(' ')}
          </span>
        ) : (
          <span className="nd-note">What the key this cockpit is signed in with may do.</span>
        )}
      </div>
      {withLines ? (
        <LinesField text={text} onText={setText} optional more="Lines only take away: allow keeps only what it names, an empty allow keeps nothing, and forbid wins." disabled={busy} />
      ) : (
        <div className="nd-field">
          <Button kind="link" className="key-add-lines" onClick={() => setWithLines(true)} disabled={busy}>
            Add lines
          </Button>
        </div>
      )}
      {error && (
        <Notice kind="error" className="key-refused">
          <WithCode text={error} />
        </Notice>
      )}
      {slow && (
        <Notice kind="warn" className="key-slow">
          AgentBus has not answered. A key may have been made. You can leave: the list shows it if so. Its value cannot be shown again, so revoke it and make another.
        </Notice>
      )}
      {held && !slow && (
        <Notice kind="warn" className="key-held">
          {busy ? 'The page stays open until AgentBus answers, so a new key is not lost.' : 'The page stayed open while AgentBus was asked, so a new key was not lost. There is none to show, so you can leave now.'}
        </Notice>
      )}
      <DialogActions>
        <Button kind="primary" type="submit" className="key-make" disabled={!ready || busy}>
          {busy ? 'Making…' : 'Make'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

// The key of an agent on edit, or for a new one the key its own will sit under,
// as the service has them now.
export interface AgentKeyRead {
  // Whether the service's keys hold lines; null until it says.
  offered: boolean | null;
  read: boolean;
  k?: ApiKey;
  // The name of the key above it.
  above?: string;
  error: string | null;
  // Reads again: the key, undefined when it is not listed. Rejects when it
  // cannot, and then holds no key: what was read before may be old.
  again: () => Promise<ApiKey | undefined>;
  setKey: (k: ApiKey) => void;
}

export function useAgentKey(api: ApiKeysApi | undefined, keyId: string | undefined): AgentKeyRead {
  const [all, setAll] = useState<ApiKey[] | null>(null);
  const [me, setMe] = useState<ApiKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offered, setOffered] = useState<boolean | null>(null);
  const again = useCallback(async () => {
    if (!api) return undefined;
    try {
      const [l, m] = await Promise.all([api.list(), api.me()]);
      setAll(l);
      setMe(m);
      setError(null);
      return l.find((x) => x.id === keyId);
    } catch (e) {
      setAll(null);
      setError((e as Error).message);
      throw e;
    }
  }, [api, keyId]);
  useEffect(() => {
    let live = true;
    api?.offered().then(
      (yes) => {
        if (!live) return;
        setOffered(yes);
        if (yes) again().catch(() => undefined);
      },
      () => live && setOffered(false),
    );
    return () => {
      live = false;
    };
  }, [api, again]);
  const k = keyId ? all?.find((x) => x.id === keyId) : undefined;
  const aboveId = keyId ? k?.made_by : me ? actsAs(me) : undefined;
  return {
    offered,
    read: !!all,
    k,
    above: all?.find((x) => x.id === aboveId)?.name ?? (!keyId && me && !me.signin ? me.name : undefined),
    error,
    again,
    setKey: (now) => setAll((l) => l?.map((x) => (x.id === now.id ? now : x)) ?? null),
  };
}

// An agent's key in its form: four switches with, in words, each line they do not
// stand for, or the lines themselves. Both are views of one value the form works
// out and saves. A key with an allow list has its lines alone. What it costs is on
// the API keys page.
export const AgentKey: React.FC<{
  at: AgentKeyRead;
  keyId?: string;
  lines: FormLines;
  onMay: (action: Narrow, may: boolean) => void;
  onText: (text: string) => void;
  // The error the form shows already.
  said?: string | null;
}> = ({ at, keyId, lines, onMay, onText, said }) => {
  const [view, setView] = useState('switches');
  const labelId = useId();
  if (!at.offered) return null;
  const missing = !!keyId && !at.k;
  // Lines that cannot be read allow nothing: a switch here would widen them.
  const fixed = missing || (!!keyId && !at.k?.policy);
  const policy = 'policy' in lines ? lines.policy : null;
  const switches = hasSwitches(policy ?? lines.under);
  const also = policy ? alsoMayNot(policy) : '';
  const help = `What its key allows, in AgentBus and through integrations. Never more than ${at.above ? `${at.above}, ` : ''}the key above it. Lines shows the same as JSON.`;
  return (
    <div className="nd-field agent-key">
      <div className="ad-role-row">
        <span className="nd-lab">
          <FieldLabel name="Its key may" id={labelId} help={help} />
        </span>
        {!fixed && switches && (
          <Seg
            label="Show its key as"
            dataKey="view"
            value={view}
            options={[
              { value: 'switches', label: 'Switches' },
              { value: 'lines', label: 'Lines' },
            ]}
            onChange={setView}
          />
        )}
      </div>
      {fixed ? (
        missing && !at.read && !at.error ? (
          <Loading />
        ) : (
          <Notice kind="warn" className="key-unread">
            {!missing ? policyWords(undefined).join(' ') : at.read ? notListed(keyId) : 'Its lines could not be read.'}
          </Notice>
        )
      ) : switches && view === 'switches' ? (
        <>
          <div className="may-list" role="group" aria-labelledby={labelId} aria-description={help}>
            {NARROWS.map((n) => {
              const except = policy && offExcept(policy, n.action);
              return (
                <div className="may-row" key={n.action}>
                  <Switch name={`may-${n.action}`} label={n.label} title={n.what} on={!!policy && mayDo(policy, n.action)} disabled={!policy} onChange={(may) => onMay(n.action, may)} />
                  {except && <span className="key-except">Off, except {except}.</span>}
                </div>
              );
            })}
          </div>
          {also && <span className="nd-note key-also">Also may not: {also}.</span>}
          {'why' in lines && <Notice kind="error">{lines.why}</Notice>}
        </>
      ) : (
        <LinesField
          bare
          text={lines.text}
          onText={(text) => {
            // The text stays while typed in, whatever it comes to.
            setView('lines');
            onText(text);
          }}
        />
      )}
      {at.error && at.error !== said && (
        <Notice kind="error">
          <WithCode text={at.error} />
        </Notice>
      )}
    </div>
  );
};
