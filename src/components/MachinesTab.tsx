import { composing } from '../utils/composing';
import { ApiTurn } from '../data/jobs';
import { turnAtWork } from '../data/turnState';
import { waitOf, waitWord } from '../data/waitWord';
import { useNow } from '../utils/useNow';
import React, { useEffect, useState } from 'react';
import { PendingMachine, RunnerInfo, SavedAgent } from '../types';
import { formatAgo } from '../utils/format';
import { Facts, InfoPanel, InfoPart } from './InfoPanel';
import type { AgentNames } from '../data/agentNames';
import type { ApiKey } from '../data/apiKeys';
import { HomeLogins } from './HomeLogins';
import { RunnersState } from './RunnersList';
import { Button, SaveReset } from './Controls';
import { ConfirmDialog } from './Dialog';
import { MachineIcon, Status } from './Icons';
import { KeyLinks, Notice, WithCode } from './Notice';
import { keyNamed, NO_NAMES } from './ApiKeys';
import { Row, RowAction, Rows } from './Row';
import { cantCheck, ineligibleWords, loginOf } from './SignInDot';
import { machineName, reasonWords } from '../data/machines';
import { harnessName, LOADING, STATE } from '../words';

// The parts of the Machines page (/machines), which was the Runners page: every machine, one runner each, with the machines
// waiting for approval on top; each machine's turns at once, set on its row;
// the picked machine, with what it reported; and the queue.

// What the person decides here: approve a waiting machine with the code it
// shows, refuse it, or remove an offline runner. Each rejects with the API's
// own words.
export interface RunnerActions {
  approve: (id: string, code: string) => Promise<void>;
  refuse: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export interface MachinesProps extends RunnersState {
  // Names for the agent homes reported by each machine.
  agents?: SavedAgent[];
  names?: AgentNames;
  // The keys, to name the one each machine joined with.
  keys?: ApiKey[];
  // The turn list, when the service keeps a queue: its queued and running
  // turns. Undefined when it keeps none.
  queue?: { turns: ApiTurn[]; error: string | null; titleOf?: (session: string) => string | undefined };
  // Undefined: a source that cannot decide, and no buttons show.
  actions?: RunnerActions;
  // Opens Add machine, for a new machine or for one in the list. Undefined: a source
  // that makes no codes.
  onAdd?: (r?: RunnerInfo) => void;
  // PUT /api/v0/runners/{id}/turns-at-once. Undefined: the number is shown,
  // not edited.
  setTurnsAtOnce?: (id: string, n: number | null) => Promise<unknown>;
}

const Sep = () => <span className="sep">·</span>;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// useMachines is the Machines page's parts: list is the machines (waiting
// machines, then the machines with their turns at once), detail the picked
// machine, queue the turns waiting and running. Called on every render of the
// page, so the pick lives while the queue is shown.
export function useMachines(m: MachinesProps | undefined): { list: React.ReactNode; detail: React.ReactNode; queue: React.ReactNode } {
  const [picked, setPicked] = useState<string | null>(null);
  if (!m) return { list: null, detail: null, queue: null };
  const { runners, error, pending, reload, actions, queue, setTurnsAtOnce } = m;
  const waiting = pending ?? [];
  // Nothing is shown until one is picked, and nothing once it left the list.
  const shownPending = waiting.find((p) => p.id === picked);
  const shown = runners?.find((r) => r.id === picked);
  const pick = (id: string) => setPicked((x) => (x === id ? null : id));
  const close = () => setPicked(null);
  const after = () => {
    setPicked(null);
    reload?.();
  };
  const list = (
    <>
      {waiting.length > 0 && <PendingList pending={waiting} runners={runners ?? []} selected={shownPending?.id} onSelect={pick} />}
      {/* A heading only beside another group. */}
      {waiting.length > 0 && <div className="pg-ctl-h">Machines</div>}
      {runners === undefined && !error && <p className="empty runners-none">{LOADING}</p>}
      {runners === null && <p className="empty runners-none">This service keeps no machines.</p>}
      {error && <Notice kind="error">{error}</Notice>}
      {runners && (
        <MachinesTable runners={runners} selected={shown?.id} onSelect={pick} onAdd={m.onAdd} setTurnsAtOnce={setTurnsAtOnce} onSet={reload} onRemove={actions?.remove} onRemoved={after} />
      )}
    </>
  );
  const detail = shownPending ? (
    <PendingDetail key={shownPending.id} p={shownPending} moves={movedBy(shownPending, runners ?? [])} actions={actions} onDone={after} onClose={close} />
  ) : shown ? (
    <RunnerDetail
      key={shown.id}
      r={shown}
      agents={m.agents}
      names={m.names}
      keys={m.keys}
      loginsUnconfirmed={error !== null}
      onAdd={m.onAdd}
      onClose={close}
    />
  ) : null;
  return { list, detail, queue: <Queue queue={queue} runners={runners} /> };
}

// The machines, one row each: its CLIs logged in, its turns at once (set
// here), and its delegated turns busy and waiting. A click picks one. One that
// is offline can be removed.
const MachinesTable: React.FC<{
  runners: RunnerInfo[];
  selected?: string;
  onSelect: (id: string) => void;
  onAdd?: () => void;
  setTurnsAtOnce?: (id: string, n: number | null) => Promise<unknown>;
  onSet?: () => void;
  onRemove?: (id: string) => Promise<unknown>;
  onRemoved: () => void;
}> = ({ runners, selected, onSelect, onAdd, setTurnsAtOnce, onSet, onRemove, onRemoved }) => {
  // Remove asks first: its sessions take no more turns after it.
  const [removing, setRemoving] = useState<RunnerInfo | null>(null);
  if (runners.length === 0)
    return (
      <p className="empty runners-none">
        No machines yet.{' '}
        {onAdd && (
          <Button kind="link" className="nd-link" onClick={() => onAdd()}>
            Add machine
          </Button>
        )}
      </p>
    );
  return (
    <>
      <Rows label="Machines" className="rn-machines" columns={['Logged in', 'Turns at once', 'Busy', 'Waiting']}>
        {runners.map((r) => {
          const inCLIs = r.harnesses.filter((h) => h.found && loginOf(h) === 'yes').map((h) => harnessName(h.name));
          return (
            <Row
              key={r.id}
              data-runner={r.id}
              icon={<MachineIcon />}
              name={r.name}
              status={<MachineStatus r={r} />}
              line={finishingWords(r)}
              on={selected === r.id}
              onSelect={() => onSelect(r.id)}
              data={[
                inCLIs.join(', ') || undefined,
                <TurnsAtOnce r={r} set={setTurnsAtOnce} onSet={onSet} />,
                r.delegated?.busy,
                r.delegated?.waiting,
              ]}
              actions={onRemove && !r.online && <RowAction act="remove" name={r.name} onClick={() => setRemoving(r)} />}
            />
          );
        })}
      </Rows>
      {removing && onRemove && (
        <ConfirmDialog
          className="rn-remove-ask"
          title={`Remove ${removing.name}?`}
          line={<WithCode text="It gets no work and its sessions stop. To bring it back, run `agentbus join` on it." />}
          action="Remove"
          busyAction="Removing…"
          onConfirm={async () => {
            await onRemove(removing.id);
            onRemoved();
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
};

// A machine whose runner finishes its turns before it stops, and how many are
// left.
const finishingWords = ({ finishing }: RunnerInfo): string | undefined =>
  finishing && (finishing.turns > 0 ? `${STATE.finishing} · ${plural(finishing.turns, 'turn')} left` : STATE.finishing);

// The AgentBus a machine runs. One that has reported and names none runs 0.7.8
// or before.
const versionOf = (r: RunnerInfo): React.ReactNode =>
  r.version || (r.generation !== undefined ? '0.7.8 or before' : <span className="dim">not reported yet</span>);

// What is wrong with a machine, if anything.
const MachineStatus: React.FC<{ r: RunnerInfo }> = ({ r }) =>
  !r.online ? (
    <Status state="offline" reason={`Offline, last seen ${formatAgo(r.last_seen) || 'never'}`} />
  ) : r.older_protocol ? (
    <Status state="refused" reason="It runs an older AgentBus" />
  ) : null;

// TurnsAtOnce is one machine's turns at once: the number, which the person
// may change (1 to 64), and Default, which returns it to the machine's own
// default (half its CPUs, 2 to 8). Each save is one PUT; a refusal shows the
// API's words.
export const TurnsAtOnce: React.FC<{ r: RunnerInfo; set?: (id: string, n: number | null) => Promise<unknown>; onSet?: () => void }> = ({ r, set, onSet }) => {
  const cap = r.capacity;
  const [text, setText] = useState(cap === undefined ? '' : String(cap));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // A newer read moves the number while nothing is typed; an unsaved edit is
  // kept and notes that the stored value changed.
  const [base, setBase] = useState(cap);
  const [storedChanged, setStoredChanged] = useState(false);
  useEffect(() => {
    if (cap !== base) {
      const clean = text.trim() === String(base ?? '');
      setBase(cap);
      if (clean) {
        setText(cap === undefined ? '' : String(cap));
        setStoredChanged(false);
      } else {
        setStoredChanged(true);
      }
    }
  }, [cap, base, text]);
  if (cap === undefined) return <span className="dim">—</span>;
  if (!set) {
    return <span className="t">{cap}</span>;
  }
  const n = Number(text.trim());
  const bad = !/^\d+$/.test(text.trim()) || n < 1 || n > 64;
  const changed = text.trim() !== String(cap);
  const send = (v: number | null) => {
    setBusy(true);
    setErr(null);
    set(r.id, v).then(
      () => {
        setBusy(false);
        setStoredChanged(false);
        onSet?.();
      },
      (e: unknown) => {
        setBusy(false);
        setErr(e instanceof Error ? e.message : String(e));
      }
    );
  };
  const reset = () => {
    setText(String(cap));
    setErr(null);
    setStoredChanged(false);
  };
  return (
    <span className="rn-atonce">
      <input
        type="text"
        inputMode="numeric"
        className="pg-num"
        aria-label={`Turns at once on ${r.name}`}
        placeholder={String(cap)}
        value={text}
        disabled={busy}
        onChange={(e) => {
          setText(e.target.value);
          setErr(null);
          if (e.target.value.trim() === String(cap)) setStoredChanged(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !composing(e.nativeEvent) && changed && !bad) send(n);
        }}
      />
      <SaveReset
        dirty={changed}
        saving={busy}
        canSave={!bad}
        onSave={() => send(n)}
        onReset={reset}
        small
        hideCleanSave
        saveClassName="rn-atonce-save"
      />
      {!changed && r.capacity_set && (
        <Button kind="link" className="rn-atonce-default" disabled={busy} onClick={() => send(null)} title="Half its CPUs, 2 to 8">
          Default
        </Button>
      )}
      {changed && storedChanged && !err && (
        <Notice kind="warn" inline>
          Stored value changed ({cap}).
        </Notice>
      )}
      {changed && bad && (
        <Notice kind="error" inline>
          1 to 64.
        </Notice>
      )}
      {err && (
        <Notice kind="error" inline>
          {err}
        </Notice>
      )}
    </span>
  );
};

// The listed machine a waiting sign-in names, if any: approving it moves
// that machine to the new sign-in.
export function movedBy(p: PendingMachine, runners: RunnerInfo[]): RunnerInfo | undefined {
  return p.machine ? runners.find((r) => r.id === p.machine) : undefined;
}

// The machines waiting for approval, as rows above the runners.
const PendingList: React.FC<{ pending: PendingMachine[]; runners: RunnerInfo[]; selected?: string; onSelect: (id: string) => void }> = ({
  pending,
  runners,
  selected,
  onSelect,
}) => (
  <div className="rn-pending">
    <div className="pg-ctl-h">Waiting for approval</div>
    <Rows label="Waiting for approval">
      {pending.map((p) => {
        const moves = movedBy(p, runners);
        return (
          <Row
            key={p.id}
            data-pending={p.id}
            icon={<MachineIcon />}
            name={p.name}
            line={`asked ${formatAgo(p.asked) || 'now'}${moves ? ` · moves ${moves.name}` : ''}`}
            on={selected === p.id}
            onSelect={() => onSelect(p.id)}
          />
        );
      })}
    </Rows>
  </div>
);

// What a machine said of itself, in words.
const osOf = (m: { os?: string; arch?: string }) => m.os && [m.os, m.arch].filter(Boolean).join(' ');
const labelsOf = (m: { labels: string[] }) => m.labels.join(', ') || <span className="dim">none</span>;

// One waiting machine: Approve with its code, or Refuse, then what it reported.
const PendingDetail: React.FC<{ p: PendingMachine; moves?: RunnerInfo; actions?: RunnerActions; onDone: () => void; onClose: () => void }> = ({ p, moves, actions, onDone, onClose }) => {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const act = (f: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    f().then(
      () => onDone(),
      (e: unknown) => {
        setBusy(false);
        setErr(e instanceof Error ? e.message : String(e));
      }
    );
  };
  return (
    <InfoPanel title={p.name} sub="waiting for approval" onClose={onClose}>
        <p className="pg-note">
          This machine ran <code>agentbus join</code>. It takes no work until you approve it. Type the code it shows.
        </p>
        {actions && (
          <form
            className="rn-approve"
            onSubmit={(e) => {
              e.preventDefault();
              if (code.trim()) act(() => actions.approve(p.id, code.trim()));
            }}
          >
            <label>
              Code shown on the machine{' '}
              <input
                aria-label="Code shown on the machine"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="XXXX-XXXX"
                autoComplete="off"
                spellCheck={false}
                maxLength={16}
              />
            </label>{' '}
            <Button kind="secondary" className="rn-refuse" disabled={busy} onClick={() => act(() => actions.refuse(p.id))}>
              Refuse
            </Button>{' '}
            <Button kind="primary" type="submit" className="rn-approve-go" disabled={busy || !code.trim()}>
              {busy ? 'Approving…' : 'Approve'}
            </Button>
          </form>
        )}
        {err && <Notice kind="error">{err}</Notice>}
        <InfoPart title="About">
          <Facts
            of={[
              [
                'Machine',
                p.machine && (
                  <>
                    <code>{p.machine}</code>
                    {moves && (
                      <>
                        {' '}
                        <Sep /> listed as {moves.name}: approving moves it to this sign-in
                      </>
                    )}
                  </>
                ),
              ],
              ['OS', osOf(p) || <span className="dim">not reported</span>],
              ['Labels', labelsOf(p)],
              [
                'Asked',
                <>
                  {new Date(p.asked).toLocaleString()} <Sep /> waits until {new Date(p.expires).toLocaleTimeString()}
                </>,
              ],
            ]}
          />
        </InfoPart>
    </InfoPanel>
  );
};

const RunnerDetail: React.FC<{
  r: RunnerInfo;
  agents?: SavedAgent[];
  names?: AgentNames;
  keys?: ApiKey[];
  loginsUnconfirmed: boolean;
  onAdd?: (r: RunnerInfo) => void;
  onClose: () => void;
}> = ({ r, agents, names, keys, loginsUnconfirmed, onAdd, onClose }) => {
  return (
    <InfoPanel title={r.name} status={<MachineStatus r={r} />} sub="machine" onClose={onClose}>
    <div className="rn-detail" data-runner={r.id}>
      <div className="tab-sum">
        {!r.online && (
          <>
            {STATE.offline}, last seen {formatAgo(r.last_seen) || 'never'}
            {r.reported_at && <Sep />}
          </>
        )}
        {r.reported_at && <>reported {formatAgo(r.reported_at) || 'now'}</>}
      </div>
      {onAdd && !r.online && (
        <p className="pg-note rn-again">
          If it has to join again,{' '}
          <Button kind="link" className="nd-link" onClick={() => onAdd(r)}>
            make a code for it
          </Button>
          .
        </p>
      )}
      {r.older_protocol ? (
        <Notice kind="error">This machine runs an older AgentBus. It takes no work until it is updated there.</Notice>
      ) : null}
      <HomeLogins machine={r} agents={agents} names={names} unconfirmed={loginsUnconfirmed} />
      {r.harnesses.length > 0 && (
        <InfoPart title="CLIs">
        <table className="grid rn-harnesses" aria-label="CLIs">
          <thead>
            <tr>
              <th>CLI</th>
              <th>Version</th>
              <th title="Your CLI sign-in on this machine">Sign-in</th>
              <th>Since</th>
            </tr>
          </thead>
          <tbody>
            {r.harnesses.map((h) => {
              const login = loginOf(h);
              return (
                <tr key={h.name} className={h.found ? '' : 'off'} data-harness={h.name}>
                  <td>{harnessName(h.name)}</td>
                  <td className="t">{h.found ? h.version || '—' : <span className="dim">not installed</span>}</td>
                  <td className={login === 'yes' ? 'ok' : login === 'no' || login === 'ineligible' ? 'bad' : 'dim'}>
                    {!(h.found || h.login) ? '—' : login === 'ineligible' ? ineligibleWords(h.name) : cantCheck(h) ? "can't check" : login}
                    {login === 'unknown' && !cantCheck(h) && h.reason && h.reason !== 'not_installed' && <span className="dim"> · {reasonWords(h.reason)}</span>}
                  </td>
                  <td className="t">{h.since ? formatAgo(h.since) || 'now' : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </InfoPart>
      )}
      <InfoPart title="About">
        <Facts
          of={[
            ['AgentBus', versionOf(r)],
            ['OS', osOf(r) || <span className="dim">not reported yet</span>],
            ['CPUs', r.inventory?.cpus],
            ['Labels', labelsOf(r)],
            ['Enrolled', r.enrolled && new Date(r.enrolled).toLocaleString()],
            ['Joined with', r.key_id && <KeyLinks text={keyNamed(r.key_id, keys ?? [], names ?? NO_NAMES)} />],
            ['Machine', <code>{r.id}</code>],
          ]}
        />
      </InfoPart>
    </div>
    </InfoPanel>
  );
};

// Queue is the turns still waiting for a runner, and those running now: two
// groups, each under its heading.
const Queue: React.FC<{ queue?: { turns: ApiTurn[]; error: string | null; titleOf?: (session: string) => string | undefined }; runners: RunnersState['runners'] }> = ({ queue, runners }) => {
  const now = useNow(!!queue?.turns.some((t) => t.state === 'submitted' && t.not_before));
  if (!queue) return <p className="empty rn-queue-all">This service keeps no turns.</p>;
  const waiting = queue.turns.filter((t) => t.state === 'submitted');
  const running = queue.turns.filter((t) => turnAtWork(t.state));
  // A queue view is built from GET /turns, which carries facts only. It names
  // a turn by its session (its title from GET /sessions where the cockpit has
  // it, else the id) and its agent, never the turn's prompt or reply.
  const what = (t: ApiTurn) => (
    <>
      <span className="rn-prompt">{queue.titleOf?.(t.session) || t.session}</span>
      <div className="note">
        {t.agent ? harnessName(t.agent) : 'agent'}
        {t.number ? ` · turn ${t.number}` : ''}
        {' · '}
        <code>{t.session}</code>
      </div>
    </>
  );
  const where = (t: ApiTurn) => (
    <td className="rn-where" data-col="Machine">
      {t.machine ? machineName(t.machine, runners) : t.state === 'submitted' ? <span className="dim">not decided yet</span> : '—'}
    </td>
  );
  return (
    <div className="rn-queue-all">
      {queue.error && <Notice kind="error">{queue.error}</Notice>}
      <div className="pg-ctl-h">Waiting</div>
      {waiting.length > 0 ? (
        <table className="grid rn-queue" aria-label="Waiting">
          <thead>
            <tr>
              <th>Turn</th>
              <th>Machine</th>
              <th>Why it waits</th>
              <th>Asked</th>
            </tr>
          </thead>
          <tbody>
            {waiting.map((t) => (
              <tr key={t.id} data-turn={t.id}>
                <td>{what(t)}</td>
                {where(t)}
                <td className="dim" data-col="Why it waits">
                  {waitWord(waitOf(t), now) ?? (t.ahead ? `${plural(t.ahead, 'earlier turn')} of its session` : 'for a free runner')}
                </td>
                <td className="t" data-col="Asked">{formatAgo(t.asked) || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="empty">No turns waiting.</p>
      )}
      <div className="pg-ctl-h">Running now</div>
      {running.length > 0 ? (
        <table className="grid rn-queue" aria-label="Running">
          <thead>
            <tr>
              <th>Turn</th>
              <th>Machine</th>
              <th>Started</th>
            </tr>
          </thead>
          <tbody>
            {running.map((t) => (
              <tr key={t.id} data-turn={t.id}>
                <td>{what(t)}</td>
                {where(t)}
                <td className="t" data-col="Started">{formatAgo(t.started) || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="empty">No turns running.</p>
      )}
    </div>
  );
};
