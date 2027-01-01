import React from 'react';
import { AgentNames, agentNames } from '../data/agentNames';
import { homeLoginOf, homeLoginState, matchesHomeLogin } from '../data/agentHome';
import { machinesFor, reasonWords, whyOnNone } from '../data/machines';
import type { RunnerHomeLogin, RunnerInfo, SavedAgent } from '../types';
import { harnessName } from '../words';
import { CopyButton } from './Icons';
import { Said } from './Said';
import { InfoPart } from './InfoPanel';

type Props =
  | { agent: SavedAgent; machines?: RunnerInfo[] | null; unconfirmed?: boolean }
  | { machine: RunnerInfo; agents?: SavedAgent[]; names?: AgentNames; unconfirmed?: boolean };

// Whether an agent's own tool is logged in, in the agent's home: on an agent's
// page a line for each machine it can run on, or why there is none, on a machine's page a line for each agent. An
// agent can run on a machine that has not probed its home yet. In the other
// direction only the machine's report says which homes are there. It reports every
// tool, so one that is not its agent's own is left out. Of an agent that is
// removed none can be told to be its own: it has one line, with no login.
export const HomeLogins: React.FC<Props> = (props) => {
  const byMachine = 'agent' in props;
  const title = 'Logins';
  const machines = byMachine ? props.machines && machinesFor(props.agent, props.machines) : undefined;
  const whyNone = byMachine ? whyOnNone(props.agent, props.machines ?? []) : [];
  const names = byMachine ? undefined : (props.names ?? agentNames(props.agents));
  const reports = byMachine ? [] : (props.machine.logins ?? []);
  const homes = reports.flatMap((l, i): { id: string; report?: RunnerHomeLogin }[] => {
    const agent = byMachine ? undefined : props.agents?.find((a) => a.id === l.agent);
    if (agent) return matchesHomeLogin(agent, l) ? [{ id: l.agent, report: l }] : [];
    // Before the agents are read, no one is said to be removed.
    return names?.gone(l.agent) && reports.findIndex((x) => x.agent === l.agent) === i ? [{ id: l.agent }] : [];
  });
  if (!byMachine && !homes.length) return null;
  return (
    <InfoPart title={title}>
      {whyNone.length > 0 ? (
        whyNone.map((why) => <div key={why}><Said text={why} /></div>)
      ) : byMachine && !machines?.length ? (
        <span className="dim">Login not known{machines && ' · no machines reported'}</span>
      ) : (
        <table className="grid home-logins" aria-label={title}>
          <tbody>
            {byMachine ? machines?.map((r) => (
              <tr key={r.id}>
                <td title={r.id}>{r.name || r.id}{!r.online && <span className="dim"> · offline</span>}</td>
                <Login machine={r} agentName={agentNames([props.agent]).of(props.agent.id)} report={homeLoginOf(r, props.agent)} unconfirmed={props.unconfirmed} />
              </tr>
            )) : homes.map(({ id, report }) => (
              <tr key={id}>
                <td title={id}>{names!.of(id)}{!report && names!.known(id) && <span className="dim"> · removed</span>}</td>
                {report ? (
                  <Login machine={props.machine} agentName={names!.of(id)} report={report} unconfirmed={props.unconfirmed} />
                ) : (
                  <td><span className="dim">Login not known</span></td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </InfoPart>
  );
};

// Yes or no only where the machine said so. unconfirmed: the machines could not
// be read again, so what they last said may be old.
const loginWords = (report: RunnerHomeLogin | undefined, unconfirmed?: boolean): string => {
  if (unconfirmed) return 'Login not known';
  if (!report || report.reason === 'not_reported') return 'Login not reported yet';
  const login = homeLoginState(report);
  if (login !== 'unknown') return `Logged in: ${login}`;
  return ['Login not known', reasonWords(report.reason)].filter(Boolean).join(': ');
};

const Login: React.FC<{ machine: RunnerInfo; agentName: string; report?: RunnerHomeLogin; unconfirmed?: boolean }> = ({ machine, agentName, report, unconfirmed }) => {
  const login = unconfirmed ? 'unknown' : homeLoginState(report);
  // A login that ran out can still read yes: the tool finds out only as it calls
  // its model, and the turn's error sends the person here. So yes has it too.
  const line = login !== 'unknown' && report?.line?.trim() ? report.line : undefined;
  return (
    <td>
      <span className={login === 'yes' ? 'ok' : login === 'no' ? 'bad' : 'dim'}>{loginWords(report, unconfirmed)}</span>
      {line && <> <CopyButton text={line} label={`Copy login command for ${agentName} (${harnessName(report!.harness)}) on ${machine.name || machine.id}`} /></>}
    </td>
  );
};
