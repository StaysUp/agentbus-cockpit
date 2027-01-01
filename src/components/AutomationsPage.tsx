import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AutomationFacts,
  AutomationsApi,
  AutomationView,
  endedStarts,
  endedWords,
  givenInputs,
  liveStarts,
  MOST_RUNS,
  nameWords,
  RunFacts,
  RunPage,
  RunStep,
  RunView,
  skipWords,
  startsWords,
  valueText,
} from '../data/automations';
import type { ListFeed } from '../data/listEvents';
import { stateWordOf, turnAtWork, turnState } from '../data/turnState';
import { useHash } from '../page';
import { DataSource, SavedAgent } from '../types';
import { formatElapsed } from '../data/liveStatus';
import { formatWhen } from '../utils/format';
import { useNow } from '../utils/useNow';
import { NewAutomationDialog, RunDialog } from './AutomationForms';
import { AutomationSteps } from './AutomationSteps';
import { AgentNames, agentNames } from '../data/agentNames';
import type { FootProps } from './ColumnFoot';
import { Button, NewButton } from './Controls';
import { ConfirmDialog } from './Dialog';
import { AutomationIcon, CopyButton, Status } from './Icons';
import { Facts, InfoPanel, InfoPart, LongText } from './InfoPanel';
import { KeyLinks, Loading, Notice } from './Notice';
import { PageFrame } from './PageFrame';
import { Row, RowAction, Rows } from './Row';
import { RunLink } from './RunLink';
import { ReadError, statusOf, useFollowedRead } from './SecretField';

// The Automations page (/automations): each file of steps that runs when it is
// called, on a schedule or when a turn ends, one row each, with when it starts
// next and how its last run went. A click shows one in the right pane: its
// steps, the key it belongs to and its runs. A run opens in place. /automations#<name> is one,
// and /automations#ar_… is a run, open in its automation.
//
// It follows the record's events (data/listEvents.ts), never a timer.

type Source = Pick<DataSource, 'automations'>;
interface Sessions {
  titleOf?: (session: string) => string | undefined;
  onOpenSession?: (session: string) => void;
}

const RUN_ID = /^ar_[0-9a-f]{16}$/;
// How many runs the detail shows at first, and each press of Older adds.
const RUNS = 20;
// How long what is on screen may stay while what was picked is read, as a
// session does (App.tsx SLOW_OPEN_MS). Then the loading line shows.
const SLOW_MS = 400;

// What the right pane shows, read whole before it is drawn, and by itself: what
// the list could not read is no reason to show less here.
interface Picked {
  at: string;
  name?: string;
  // null: it was removed, or the key may not read it.
  view: AutomationView | null;
  runs: RunPage | null;
  // The run the address names.
  run?: RunView;
  // Why nothing could be read.
  error?: string;
  // Why its runs could not be.
  runsError?: string;
}

async function readPicked(api: AutomationsApi, at: string, runs: number): Promise<Picked> {
  let name: string | undefined;
  try {
    const run = RUN_ID.test(at) ? await api.run(at) : undefined;
    const of = (name = run ? run.automation : decodeURIComponent(at));
    const [view, page] = await Promise.all([
      api.one(of).catch((e) => {
        if (statusOf(e) === 404 || (run && statusOf(e) === 403)) return null;
        throw e;
      }),
      api.runs(runs, of).catch((e: Error) => e),
    ]);
    return { at, name, view, run, ...(page instanceof Error ? { runs: null, runsError: page.message } : { runs: page }) };
  } catch (e) {
    return { at, name, view: null, runs: null, error: (e as Error).message };
  }
}

// Whether wait has lasted SLOW_MS.
function useSlow(wait: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(t);
      setSlow(false);
    };
  }, [wait]);
  return slow;
}

const runStatus = (r: RunFacts) => <Status state={turnState(r.state)} reason={r.error} />;

export const AutomationsPage: React.FC<FootProps & Sessions & { source: Source; feed?: ListFeed; agents?: SavedAgent[]; names?: AgentNames }> = ({ source, feed, agents, names: given, titleOf, onOpenSession, ...foot }) => {
  const names = useMemo(() => given ?? agentNames(agents), [given, agents]);
  const [hash, setHash] = useHash();
  const at = hash.slice(1);
  const api = useMemo(() => source.automations!(), [source]);
  const read = useCallback(() => api.list(), [api]);
  const { value, error, reload } = useFollowedRead(feed, 'automations', read);

  // How many runs are shown of the one picked.
  const [shownRuns, setShownRuns] = useState({ at, n: RUNS });
  const runs = shownRuns.at === at ? shownRuns.n : RUNS;
  const readPick = useCallback(async () => (at ? readPicked(api, at, runs) : null), [api, at, runs]);
  const pick = useFollowedRead(feed, 'automations', readPick);
  // The one before stays until the one picked is read.
  const drawn = at ? pick.value : null;
  const waits = !!at && drawn?.at !== at;
  const slow = useSlow(waits);
  // The page opens with the detail its address names, not before it.
  const opened = useRef(false);
  const ready = value !== undefined && (opened.current || !waits || slow);
  if (ready) opened.current = true;

  const [adding, setAdding] = useState(false);
  const [starting, setStarting] = useState<AutomationFacts | null>(null);
  const [removing, setRemoving] = useState<AutomationFacts | null>(null);
  const { stopping, refused, stop } = useStop(api, () => {
    void reload();
    void pick.reload();
  });

  const list = value ?? [];
  const nameAt = drawn?.at === at ? drawn.name : at;
  const titleOfName = (name: string) => list.find((a) => a.name === name)?.title || nameWords(name);
  const startsOf = (on: AutomationFacts['on'], given: Record<string, unknown>) => startsWords(on, given, titleOfName, (id) => titleOf?.(id), names.written);

  const main = (
    <>
      <ReadError error={error} onAgain={reload} />
      {!ready && !error && <Loading />}
      {ready && value && list.length === 0 && <p className="empty">No automations.</p>}
      {ready && list.length > 0 && (
        <Rows label="Automations" className="many" columns={['Next start', 'Last run']}>
          {list.map((a) => {
            const title = a.title;
            const last = a.last_run;
            const ended = a.ended_starts?.length ? endedWords(a.on, a.ended_starts, (on) => startsOf(on, {})) : undefined;
            const working = last && turnAtWork(last.state) ? last.id : undefined;
            return (
              <Row
                key={a.name}
                data-automation={a.name}
                icon={<AutomationIcon />}
                name={title}
                on={!!at && nameAt === a.name}
                onSelect={() => setHash(nameAt === a.name ? '' : `#${a.name}`)}
                className={ended && 'auto-ended'}
                status={ended ? <Status state="needs" reason={ended} /> : last && runStatus(last)}
                line={ended ?? startsOf(a.on, {})}
                data={[
                  a.due ? formatWhen(a.due) : liveStarts(a.on, a.ended_starts).schedule && <Unknown why={DUE_HIDDEN} />,
                  last ? `${stateWordOf(last.state)}, ${formatWhen(last.started)}` : a.runs_hidden && <Unknown why={RUNS_HIDDEN} />,
                ]}
                actions={
                  <>
                    {working && <RowAction act="stop" name={title} disabled={stopping.has(working)} onClick={() => stop(working)} />}
                    {liveStarts(a.on, a.ended_starts).call && <RowAction act="run" name={title} onClick={() => setStarting(a)} />}
                    <RowAction act="remove" name={title} onClick={() => setRemoving(a)} />
                  </>
                }
              >
                {working && refused.get(working) && (
                  <Notice kind="error" role="alert">
                    {refused.get(working)}
                  </Notice>
                )}
              </Row>
            );
          })}
        </Rows>
      )}
    </>
  );

  const close = () => setHash('');
  let side: React.ReactNode;
  if (at && value !== null) {
    if (slow && waits) {
      side = (
        <InfoPanel key="reading" title={RUN_ID.test(at) ? 'Run' : titleOfName(at)} onClose={close}>
          <Loading />
        </InfoPanel>
      );
    } else if (drawn) {
      side = (
        <InfoPanel key={drawn.at} title={drawn.name ? drawn.view?.package.title ?? titleOfName(drawn.name) : 'Run'} onClose={close}>
          {!drawn.view && !drawn.error && <Notice kind="warn">It is not here now: it was removed, or your key may not read it.</Notice>}
          {drawn.view && <About of={drawn.view} startsOf={startsOf} agent={agents?.find((a) => a.key_id && a.key_id === drawn.view!.key)?.name} />}
          {(drawn.runs || drawn.run) && api && (
            <InfoPart title="Runs">
              <Runs
                of={drawn}
                api={api}
                feed={feed}
                titleOf={titleOf}
                onOpenSession={onOpenSession}
                stopping={stopping}
                refused={refused}
                onStop={stop}
                onOlder={runs < MOST_RUNS ? () => setShownRuns({ at, n: Math.min(runs + RUNS, MOST_RUNS) }) : undefined}
              />
            </InfoPart>
          )}
          <ReadError error={drawn.error ?? drawn.runsError ?? null} onAgain={pick.reload} />
          {drawn.view && <Contents of={drawn.view} names={names} titleOfName={titleOfName} titleOf={titleOf} onOpenSession={onOpenSession} />}
        </InfoPanel>
      );
    }
  }

  return (
    <>
      <PageFrame
        {...foot}
        title="Automations"
        current="automations"
        action={ready && value && <NewButton label="New automation" className="new-automation" onClick={() => setAdding(true)} />}
        main={main}
        side={side}
      />
      {adding && api && (
        <NewAutomationDialog
          api={api}
          titleOf={titleOfName}
          agentOf={names.written}
          onAdded={(a) => {
            setAdding(false);
            void reload();
            // The one open already is read again: it was not here before.
            if (nameAt === a.package.package) void pick.reload();
            setHash(`#${a.package.package}`);
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {starting && api && (
        <RunDialog
          api={api}
          name={starting.name}
          title={starting.title}
          onStarted={(run) => {
            setStarting(null);
            setHash(`#${run}`);
            void reload();
          }}
          onClose={() => setStarting(null)}
        />
      )}
      {removing && api && (
        <ConfirmDialog
          className="auto-remove-ask"
          title={`Remove ${removing.title}?`}
          line="Its runs at work stop, and nothing starts it again. Its agents and the key it belongs to stay. To bring it back, add its file again: copy that from its detail first."
          action="Remove"
          busyAction="Removing…"
          onConfirm={async () => {
            try {
              await api.remove(removing.name);
            } catch (e) {
              // Already removed is what was asked for.
              if (statusOf(e) !== 404) throw e;
            } finally {
              void reload();
            }
            if (nameAt === removing.name) close();
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
};

// Stop, for a run wherever it is shown: the runs being stopped, and each
// refusal, by the run's id.
function useStop(api: AutomationsApi | null, onDone: () => void) {
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(new Map());
  const stop = async (run: string) => {
    if (!api || stopping.has(run)) return;
    setStopping((s) => new Set([...s, run]));
    setRefused((r) => new Map([...r].filter(([id]) => id !== run)));
    try {
      await api.stop(run);
    } catch (e) {
      // 409: it ended by itself meanwhile, and the lists say so.
      if (statusOf(e) !== 409) setRefused((r) => new Map([...r, [run, (e as Error).message]]));
    }
    setStopping((s) => new Set([...s].filter((id) => id !== run)));
    onDone();
  };
  return { stopping, refused, stop };
}

// The words where a time or a state could be, and why it is not there.
const Unknown: React.FC<{ why: string }> = ({ why }) => <span title={why}>Not known</span>;
const RUNS_HIDDEN = 'Your key may not read its runs.';
const DUE_HIDDEN = 'Your key may not read when.';

// What it is, when it starts, whose it is and with which key it acts. agent is the
// one whose key it belongs to, if any.
const About: React.FC<{
  of: AutomationView;
  startsOf: (on: AutomationFacts['on'], given: Record<string, unknown>) => string | undefined;
  agent?: string;
}> = ({ of: v, startsOf, agent }) => {
  const say = (of: AutomationFacts['on']) => startsOf(of, givenInputs(v));
  const ended = v.ended_starts ?? [];
  const on = liveStarts(v.package.on, ended);
  const own = !!(on.schedule || on.event);
  return (
    <>
      {v.package.description && <LongText text={v.package.description} />}
      <Facts
        of={[
          ['Starts', say(on) ?? (ended.length > 0 && 'Nothing starts it any more')],
          [
            'No longer',
            ended.length > 0 && (
              <>
                {endedStarts(v.package.on, ended, say).map((e) => (
                  <div key={e.words}>{[e.words, formatWhen(e.at)].filter(Boolean).join(', ')}</div>
                ))}
                To bring it back, remove the automation and add it again.
              </>
            ),
          ],
          ['Next start', on.schedule && (formatWhen(v.due) || `Not known: ${DUE_HIDDEN.charAt(0).toLowerCase()}${DUE_HIDDEN.slice(1)}`)],
          ['Last skipped', v.skipped && <KeyLinks text={[formatWhen(v.skipped.due), skipWords(v.skipped)].filter(Boolean).join(': ')} />],
          [
            'Belongs to',
            v.key ? (
              <>
                {agent && `The key of ${agent}, `}
                <code>
                  <KeyLinks text={v.key} />
                </code>
              </>
            ) : (
              'A key your key may not read'
            ),
          ],
          ['Acts with', [own && 'That key', on.call && (own ? 'when called, the key of who calls it' : 'The key of who calls it')].filter(Boolean).join('; ')],
          ['Version', `v${v.package.version}`],
          ['Added', formatWhen(v.added)],
        ]}
      />
    </>
  );
};

const Id: React.FC<{ id: string }> = ({ id }) => (
  <>
    <code>{id}</code> <CopyButton text={id} onScreen />
  </>
);

const SessionLink: React.FC<Sessions & { id: string; children?: React.ReactNode }> = ({ id, titleOf, onOpenSession, children }) =>
  onOpenSession ? (
    <Button kind="link" data-session-link={id} onClick={() => onOpenSession(id)}>
      {children ?? titleOf?.(id) ?? 'Session'}
    </Button>
  ) : (
    <>{children ?? titleOf?.(id) ?? <Id id={id} />}</>
  );

// A value of an input: an agent by its name, a session by its title, any other id to copy.
const InputValue: React.FC<Sessions & { v: unknown; agentOf: (text: string) => string }> = ({ v, agentOf, ...sessions }) => {
  const text = valueText(v);
  const agent = agentOf(text);
  if (agent !== text) return <span title={text}>{agent}</span>;
  if (sessions.titleOf?.(text)) return <SessionLink id={text} {...sessions} />;
  return /^(?:[a-z]+_[0-9a-f]{16}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(text) ? <Id id={text} /> : <>{text}</>;
};

// A long text, folded.
const Folded: React.FC<{ title: string; text: string }> = ({ title, text }) => (
  <details className="auto-fold">
    <summary>{title}</summary>
    <CopyButton text={text} onScreen />
    <pre className="ctx-text">{text}</pre>
  </details>
);

// Its steps, the inputs it was given, and its file.
const Contents: React.FC<Sessions & { of: AutomationView; names: AgentNames; titleOfName: (name: string) => string }> = ({ of: v, names, titleOfName, ...sessions }) => {
  const given = givenInputs(v);
  const inputs = Object.keys(v.package.inputs?.properties ?? {});
  return (
    <>
      <InfoPart title="Steps">
        <AutomationSteps of={v.package} given={given} titleOf={titleOfName} agentOf={names.written} />
      </InfoPart>
      {inputs.length > 0 && (
        <InfoPart title="Inputs">
          <Facts of={inputs.map((name) => [name, given[name] === undefined ? <span className="dim">not given</span> : <InputValue v={given[name]} agentOf={names.written} {...sessions} />])} />
        </InfoPart>
      )}
      <FileText of={v} />
    </>
  );
};

// Its file as YAML, the form it is written in. The service keeps what it read
// of the file, so a comment is not in it.
const FileText: React.FC<{ of: AutomationView }> = ({ of }) => {
  const [text, setText] = useState<string | null>(null);
  const file = JSON.stringify(of.package);
  useEffect(() => {
    let live = true;
    void import('yaml').then(({ stringify }) => {
      const { source: _by, ...written } = JSON.parse(file) as Record<string, unknown>;
      if (live) setText(stringify(written));
    });
    return () => {
      live = false;
    };
  }, [file]);
  return <Folded title="File" text={text ?? file} />;
};

// Its runs, newest first. One the address names that is older than those read
// goes last.
const Runs: React.FC<
  Sessions & {
    of: Picked;
    api: AutomationsApi;
    feed?: ListFeed;
    stopping: ReadonlySet<string>;
    refused: ReadonlyMap<string, string>;
    onStop: (run: string) => void;
    onOlder?: () => void;
  }
> = ({ of, api, feed, stopping, refused, onStop, onOlder, ...sessions }) => {
  const [open, setOpen] = useState(of.run?.id);
  const page = of.runs?.runs ?? [];
  const list = of.run && !page.some((r) => r.id === of.run!.id) ? [...page, of.run] : page;
  const now = useNow(list.some((r) => turnAtWork(r.state)));
  if (!list.length) return of.runs && <p className="empty">{of.runs.hidden ? RUNS_HIDDEN : 'No runs.'}</p>;
  const took = (r: RunFacts) => formatElapsed(Math.max(0, (r.ended ? Date.parse(r.ended) : now) - Date.parse(r.started)));
  return (
    <>
      <Rows label="Runs">
        {list.map((r) => {
          const when = formatWhen(r.started);
          const by = TRIGGERS[r.trigger];
          return (
            <Row
              key={r.id}
              data-run={r.id}
              className="auto-run-row"
              name={when}
              on={open === r.id}
              onSelect={() => setOpen((x) => (x === r.id ? undefined : r.id))}
              status={runStatus(r)}
              line={r.error}
              data={[[stateWordOf(r.state), took(r), by].filter(Boolean).join(' · ')]}
              actions={turnAtWork(r.state) && <RowAction act="stop" name={`the run of ${when}`} disabled={stopping.has(r.id)} onClick={() => onStop(r.id)} />}
            >
              {(open === r.id || refused.has(r.id)) && (
                <>
                  {refused.has(r.id) && (
                    <Notice kind="error" role="alert">
                      {refused.get(r.id)}
                    </Notice>
                  )}
                  {open === r.id && <OpenedRun facts={r} first={of.run?.id === r.id ? of.run : undefined} api={api} feed={feed} {...sessions} />}
                </>
              )}
            </Row>
          );
        })}
      </Rows>
      {of.runs?.more && onOlder && (
        <Button kind="link" className="auto-older" onClick={onOlder}>
          Older runs
        </Button>
      )}
    </>
  );
};

const TRIGGERS: Record<string, string> = { call: 'A call', schedule: 'Its schedule', event: "A turn's end", step: 'A step of another run' };

// One run, open under its row: what started it, each step, and its result.
const OpenedRun: React.FC<Sessions & { facts: RunFacts; first?: RunView; api: AutomationsApi; feed?: ListFeed }> = ({ facts, first, api, feed, ...sessions }) => {
  // One that has ended changes no more: what the page read of it is not read again.
  const whole = first && !turnAtWork(first.state) ? first : undefined;
  const read = useCallback(async () => whole ?? api.run(facts.id), [api, facts.id, whole]);
  const { value, error, reload } = useFollowedRead(turnAtWork(facts.state) ? feed : undefined, 'run', read);
  const run = value ?? first;
  const slow = useSlow(!run && !error);
  // Its row says it moved on, such as after a Stop: it is read again.
  const was = useRef(facts.state);
  useEffect(() => {
    if (was.current !== facts.state) void reload();
    was.current = facts.state;
  }, [facts.state, reload]);
  const outputs = Object.entries(run?.outputs ?? {});
  return (
    <>
      <ReadError error={error} onAgain={reload} />
      {slow && <Loading />}
      {run && (
        <>
          <Facts
            of={[
              ['Started by', <StartedBy key="by" of={run} {...sessions} />],
              ['Run', <Id key="id" id={run.id} />],
            ]}
          />
          {run.error && !run.failed_step && <Notice kind="error">{run.error}</Notice>}
          <Rows label="Steps of the run" className="auto-steps">
            {run.steps.map((s) => (
              <StepRow key={s.id} of={s} ended={!turnAtWork(run.state)} {...sessions} />
            ))}
          </Rows>
          {outputs.map(([name, v]) => (
            <Folded key={name} title={outputs.length === 1 && name === 'result' ? 'Result of the run' : `Result of the run: ${name}`} text={valueText(v)} />
          ))}
        </>
      )}
    </>
  );
};

const StartedBy: React.FC<Sessions & { of: RunView }> = ({ of: r, ...sessions }) => {
  const words = TRIGGERS[r.trigger] ?? r.trigger;
  if (r.trigger === 'schedule') return `${words}${r.due ? `, due ${formatWhen(r.due)}` : ''}`;
  if (r.trigger === 'step') return <RunLink run={r.origin?.run}>{r.origin ? `Step ${r.origin.step} of another run` : words}</RunLink>;
  const session = r.trigger === 'event' ? r.event?.session : r.trigger === 'call' ? r.session : undefined;
  return (
    <>
      {words}
      {session && (
        <>
          {' in '}
          <SessionLink id={session} {...sessions}>
            {sessions.titleOf?.(session) ?? 'a session'}
          </SessionLink>
        </>
      )}
    </>
  );
};

const StepRow: React.FC<Sessions & { of: RunStep; ended: boolean }> = ({ of: s, ended, ...sessions }) => {
  const state = turnState(s.state);
  return (
    <Row
      data-step={s.id}
      name={s.id}
      status={state && <Status state={state} reason={s.error} />}
      data={[
        state ? stateWordOf(s.state) : ended ? 'not started' : 'waiting',
        s.session && (
          <SessionLink key="session" id={s.session} {...sessions}>
            Its session
          </SessionLink>
        ),
        s.run && (
          <RunLink key="run" run={s.run}>
            Its run
          </RunLink>
        ),
      ].filter(Boolean)}
    >
      {(s.error || s.result) && (
        <>
          {s.error && <Notice kind="error">{s.error}</Notice>}
          {s.result && <Folded title="Result" text={s.result} />}
        </>
      )}
    </Row>
  );
};
