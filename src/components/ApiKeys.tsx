import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiKey,
  ApiKeysApi,
  CostRow,
  endsMe,
  isStale,
  KeyMade,
  KeyNode,
  keyTree,
  MadeKey,
  policyText,
  policyWords,
  writtenPolicy,
} from '../data/apiKeys';
import { setLeaveGuard } from '../page';
import { formatWhen } from '../utils/format';
import { CardHead } from './ConnectStep';
import { Cost } from './Cost';
import { Button, FieldLabel, NewButton, SaveReset } from './Controls';
import { ConfirmDialog, Dialog, DialogActions } from './Dialog';
import { CopyButton } from './Icons';
import { Loading, Notice, WithCode } from './Notice';
import { ColHead } from './PageFrame';

// The Secrets page's API keys view (/secrets#keys): AgentBus's own keys as the
// tree they are, who made which. The person's keys, the cockpit's sign-ins and
// each agent's own key read apart. A key's lines change in place (PATCH, with
// the version read); "+ New" makes a key by name, its lines optional; Revoke
// first shows what would end. Shown only by a service whose keys hold lines.

const WEEK_MS = 7 * 86_400_000;

// What a key is, in one word, for its row.
function kindOf(k: ApiKey): string {
  if (k.agent) return 'agent';
  if (k.signin) return 'sign-in';
  if (!k.made_by) return 'root';
  return 'API key';
}

// Agents' names by id: an agent's key is named "agent <id>" by the service.
export type AgentNames = (id: string) => string | undefined;
const keyName = (k: ApiKey, agents?: AgentNames) => (k.agent ? `agent ${agents?.(k.agent) ?? k.agent}` : k.name);

// A key by its name and id, when the list has it; else its id.
const named = (id: string, all: ApiKey[]) => {
  const k = all.find((x) => x.id === id);
  return k ? `${k.name}, ${k.id}` : id;
};

// What a key inherits: the keys above it, nearest first, as the service says.
export const Inherits: React.FC<{ k: ApiKey; all: ApiKey[] }> = ({ k, all }) => {
  const up = k.inherits ?? (k.made_by ? [k.made_by] : []);
  return (
    <span className="nd-note key-from">
      {up.length === 0 ? 'The root key: nothing above it.' : `Inside what ${up.map((id) => named(id, all)).join(', then ')} allow${up.length > 1 ? '' : 's'}.`}
    </span>
  );
};

// The lines a key holds, in words, and what it inherits: on a key's row, on
// an agent's page, and in "+ New".
export const KeyLines: React.FC<{ k: ApiKey; all: ApiKey[] }> = ({ k, all }) => (
  <>
    <span className="nd-note key-policy">{policyWords(k.policy).join(' ')}</span>
    <Inherits k={k} all={all} />
  </>
);

// Why calls are not counted in full (GET /api/v0/costs, not_counted).
const WHY: Record<string, string> = { no_price: 'no known price', no_usage: 'no usage in the reply', partial: 'priced in part' };

// The week's cost on a key's row: what its calls cost, and which are not
// counted in full, by model and why. An unknown cost is said, never $0.
// Nothing at all with no calls.
export const WeekCost: React.FC<{ row?: CostRow; what: string }> = ({ row, what }) => {
  if (!row || row.calls === 0) return null;
  const missing = row.not_counted_calls;
  const list = (row.not_counted ?? []).map((n) => `${n.calls} ${n.model ? `${n.model} ` : ''}(${WHY[n.why] ?? n.why})`).join(', ');
  return (
    <span className="nd-note key-cost">
      {what} this week: {row.cost_usd === null ? 'cost not known' : <Cost usd={row.cost_usd} complete={row.cost_complete} />}, {row.calls} model call
      {row.calls === 1 ? '' : 's'}
      {missing > 0 ? `, ${missing} not counted in full: ${list}` : row.cost_complete ? '' : ', and the record lost some events'}.
    </span>
  );
};

// Change a key's lines: the editor holds the key's own lines as JSON. Save
// sends them with the version read. A 409 keeps what was typed and shows the
// service's words and the lines now in force.
export const LinesEditor: React.FC<{ k: ApiKey; api: Pick<ApiKeysApi, 'update' | 'list'>; onSaved: (k: ApiKey) => void }> = ({ k, api, onSaved }) => {
  const [base, setBase] = useState(k);
  const [text, setText] = useState(() => policyText(k.policy));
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
  const read = writtenPolicy(text);
  const save = async () => {
    if (!('policy' in read) || saving) return;
    setSaving(true);
    setError(null);
    setWarnings([]);
    try {
      const now = await api.update(base.id, stale?.version ?? base.version ?? 1, read.policy);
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
      <label>
        <FieldLabel name="Its own lines" />
        <textarea name="lines" rows={7} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} disabled={saving} />
        <span className="nd-note">{'why' in read ? read.why : policyWords(read.policy).join(' ')}</span>
      </label>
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

const KeyRow: React.FC<{
  node: KeyNode;
  all: ApiKey[];
  me: ApiKey | null;
  api: ApiKeysApi;
  costs: Map<string, CostRow>;
  agents?: AgentNames;
  onRevoke: (k: ApiKey) => void;
  onSaved: () => void;
}> = ({ node, all, me, api, costs, agents, onRevoke, onSaved }) => {
  const { k } = node;
  const [open, setOpen] = useState(false);
  const made = formatWhen(k.created);
  const used = formatWhen(k.last_used);
  // The key this cockpit calls with, and, for a sign-in, the key it holds.
  const mine = me?.id === k.id ? '. This cockpit is signed in with it.' : me?.signin && me.made_by === k.id ? '. This cockpit acts with it, through its sign-in.' : '';
  return (
    <li className="key-node">
      <div className="connect-step key-row" data-key={k.id} data-kind={kindOf(k)} data-phase={k.policy ? 'connected' : 'not-connected'}>
        <CardHead name={keyName(k, agents)} ok={!!k.policy} state={k.policy ? kindOf(k) : 'lines not read'} detail={made ? `made ${made}` : undefined}>
          {!k.signin && (
            <Button kind="link" className="key-change" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
              {open ? 'Close' : 'Change lines'}
            </Button>
          )}
          <Button kind="secondary" small className="key-revoke" onClick={() => onRevoke(k)} aria-label={`Revoke ${keyName(k, agents)}`}>
            Revoke
          </Button>
        </CardHead>
        {k.signin ? (
          <span className="nd-note key-policy">
            A cockpit sign-in. It holds {named(k.made_by ?? '', all)} in a browser and has no lines of its own: change that key's.
          </span>
        ) : (
          <KeyLines k={k} all={all} />
        )}
        {k.agent && (
          <span className="nd-note key-agent">
            The key of agent {agents?.(k.agent) ? `${agents(k.agent)}, ${k.agent}` : k.agent}. It has no value: only the agent's turns act with it.
          </span>
        )}
        <WeekCost row={costs.get(k.id)} what={k.agent ? 'Its turns' : 'Work it started'} />
        <span className="nd-note">
          <code>{k.id}</code>, {used ? `last used ${used}` : 'never used'}
          {mine}
        </span>
        {open && !k.signin && (
          <LinesEditor
            k={k}
            api={api}
            onSaved={() => {
              onSaved();
            }}
          />
        )}
      </div>
      {node.below.length > 0 && (
        <ul className="key-level">
          {node.below.map((n) => (
            <KeyRow key={n.k.id} node={n} all={all} me={me} api={api} costs={costs} agents={agents} onRevoke={onRevoke} onSaved={onSaved} />
          ))}
        </ul>
      )}
    </li>
  );
};

// The New API key dialog is the page's, not this view's (SecretsPage): the
// view goes with the address's hash, and the dialog may hold a key not copied
// yet. sent counts the requests it has made: the list is read again after each.
export const ApiKeysView: React.FC<{ api: ApiKeysApi; sent: number; onNew: () => void; onOpenTurn?: (session: string) => void; agents?: AgentNames }> = ({ api, sent, onNew, onOpenTurn, agents }) => {
  const [list, setList] = useState<ApiKey[] | null>(null);
  const [me, setMe] = useState<ApiKey | null>(null);
  const [costs, setCosts] = useState<Map<string, CostRow>>(() => new Map());
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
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
    reload();
    return () => {
      seq.current++;
    };
  }, [reload, sent]);
  // Agents' keys keep the agent's id: shown by kind, the person's first.
  const tree = list ? keyTree(list) : [];

  return (
    <>
      <ColHead title="API keys" action={<NewButton label="New API key" className="new-key" onClick={onNew} />} />
      <div className="colbody pg-body">
        {error && (
          <Notice kind="error">
            <WithCode text={error} />{' '}
            <Button kind="link" onClick={reload}>
              Read again
            </Button>
          </Notice>
        )}
        {!list && !error && <Loading />}
        {list && list.length === 0 && <p className="empty">No API keys.</p>}
        {list && list.length > 0 && (
          <ul className="key-level key-tree">
            {tree.map((n) => (
              <KeyRow key={n.k.id} node={n} all={list} me={me} api={api} costs={costs} agents={agents} onRevoke={setRevoking} onSaved={reload} />
            ))}
          </ul>
        )}
      </div>
      {revoking && list && (
        <RevokeDialog k={revoking} name={keyName(revoking, agents)} me={me} api={api} onOpenTurn={onOpenTurn} onDone={reload} onClose={() => setRevoking(null)} />
      )}
    </>
  );
};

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
  const ownAgent = k.agent ? agents.find((a) => a.key_id === k.id)?.name ?? k.agent : null;
  const otherAgents = agents.filter((a) => a.key_id !== k.id);
  const turns = made?.goes_on.turns ?? [];
  const line = (
    <>
      <p>
        From its next use it is refused{keys.length ? ', and so is every key below it' : ''}. Running turns finish. What is done stays, and this cannot be undone.
        {ownAgent && ` It is the key of agent ${ownAgent}: the agent's work ends, and it takes no new turn.`}
      </p>
      {!made && !readError && <Loading />}
      {readError && <Notice kind="error">{readError}</Notice>}
      {made && (
        <div className="kvs key-ends">
          <span>Ends</span>
          <span>
            {keys.length + otherAgents.length === 0
              ? 'Nothing below it.'
              : [...keys.map((x) => `key ${x.name}, ${x.id}`), ...otherAgents.map((a) => `agent ${a.name}`)].join('; ')}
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
      title={`Revoke ${name ?? k.name}?`}
      line={line}
      warn={endsMe(k, me) ? <WithCode text={`This cockpit is signed in with ${me?.id === k.id ? 'this key' : 'a key below it'}. Revoking it signs you out here. Run \`agentbus open\` for a new sign-in link.`} /> : undefined}
      action="Revoke"
      busyAction="Revoking…"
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
// page, Back included, is held (onHeld puts the page's address right), and
// closing or reloading the tab asks first. A make not answered in SLOW_MS
// lets go: the person is told a key may have been made, and may leave.
export const NewKeyDialog: React.FC<{ api: ApiKeysApi; onSent: () => void; onHeld: () => void; onClose: () => void }> = ({ api, onSent, onHeld, onClose }) => {
  const [name, setName] = useState('');
  const [withLines, setWithLines] = useState(false);
  const [text, setText] = useState('{\n  "forbid": []\n}');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [above, setAbove] = useState<{ k: ApiKey; all: ApiKey[] } | null>(null);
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
  const heldRef = useRef(onHeld);
  heldRef.current = onHeld;
  useEffect(() => {
    if (!holding) return;
    setLeaveGuard(() => {
      setHeld(true);
      heldRef.current();
    });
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
        const acts = me.signin && me.made_by ? all.find((x) => x.id === me.made_by) ?? me : me;
        setAbove({ k: acts, all });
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
          <>
            <span className="nd-note">
              Everything {above.k.name}, {above.k.id}, may do. {policyWords(above.k.policy).join(' ')}
            </span>
            <Inherits k={above.k} all={above.all} />
          </>
        ) : (
          <span className="nd-note">Everything the key this cockpit is signed in with may do.</span>
        )}
      </div>
      {withLines ? (
        <label>
          <FieldLabel name="Its own lines" optional />
          <textarea name="lines" rows={7} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} disabled={busy} />
          <span className="nd-note">
            {read && 'why' in read
              ? read.why
              : `${policyWords(read && 'policy' in read ? read.policy : undefined).join(' ')} Lines only take away: allow keeps only what it names, an empty allow keeps nothing, and forbid wins.`}
          </span>
        </label>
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


// An agent's key on its page: the agent's own lines and what it inherits, the
// same rows as on the keys view, with the lines editor and the week's cost.
// For a new agent, what its key will inherit: the key this cockpit acts with.
export const AgentKey: React.FC<{ api: ApiKeysApi; keyId?: string }> = ({ api, keyId }) => {
  const [all, setAll] = useState<ApiKey[] | null>(null);
  const [me, setMe] = useState<ApiKey | null>(null);
  const [cost, setCost] = useState<CostRow | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [offered, setOffered] = useState<boolean | null>(null);
  const read = useCallback(() => {
    api.offered().then(
      (yes) => {
        setOffered(yes);
        if (!yes) return;
        Promise.all([api.list(), api.me()]).then(
          ([l, m]) => {
            setAll(l);
            setMe(m);
          },
          (e: Error) => setError(e.message),
        );
        if (keyId && api.costs) {
          const from = new Date(Date.now() - WEEK_MS).toISOString().replace(/\.\d+Z$/, 'Z');
          api.costs('acting_key', from).then((rows) => setCost(rows.find((r) => r.id === keyId)), () => undefined);
        }
      },
      () => setOffered(false),
    );
  }, [api, keyId]);
  useEffect(read, [read]);
  if (!offered) return null;
  const k = keyId ? all?.find((x) => x.id === keyId) : undefined;
  const above = me ? (me.signin && me.made_by ? all?.find((x) => x.id === me.made_by) ?? me : me) : undefined;
  return (
    <div className="nd-field agent-key">
      <FieldLabel name="Its key" />
      {error && (
        <Notice kind="error">
          <WithCode text={error} />
        </Notice>
      )}
      {!all && !error && <Loading />}
      {all && keyId && !k && <span className="nd-note">Its key, {keyId}, is not in the list: it was revoked, or your key may not read it.</span>}
      {all && k && (
        <>
          <KeyLines k={k} all={all} />
          <WeekCost row={cost} what="Its turns" />
          <span className="nd-note">
            <code>{k.id}</code>. It has no value: only the agent's turns act with it.{' '}
            <Button kind="link" className="key-change" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
              {open ? 'Close' : 'Change lines'}
            </Button>
          </span>
          {open && <LinesEditor k={k} api={api} onSaved={read} />}
        </>
      )}
      {all && !keyId && above && (
        <span className="nd-note key-inherits">
          It gets a key of its own, inside what {above.name}, {above.id}, may do. {policyWords(above.policy).join(' ')}
        </span>
      )}
    </div>
  );
};
