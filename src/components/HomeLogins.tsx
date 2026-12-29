import React from 'react';
import { homeLoginOf, homeLoginState, matchesHomeLogin } from '../data/agentHome';
import { reasonWords } from '../data/machines';
import type { RunnerHomeLogin, RunnerInfo, SavedAgent } from '../types';
import { harnessName } from '../words';
import { CopyButton } from './Icons';
import { InfoPart } from './InfoPanel';

type Props =
  | { agent: SavedAgent; machines?: RunnerInfo[] | null; unconfirmed?: boolean }
  | { machine: RunnerInfo; agents?: SavedAgent[]; unconfirmed?: boolean };

// An agent can run on a machine that has not probed its home yet. In the
// other direction only the machine's report says which homes are there.
export const HomeLogins: React.FC<Props> = (props) => {
  const byMachine = 'agent' in props;
  const title = byMachine ? 'Sign-ins' : 'Agent homes';
  const machines = byMachine ? props.machines : undefined;
  if (!byMachine && !props.machine.logins?.length) return null;
  return (
    <InfoPart title={title}>
      {byMachine && !machines?.length ? (
        <span className="dim">Sign-in not known{machines && ' · no machines reported'}</span>
      ) : (
        <table className="grid home-logins" aria-label={title}>
          <thead>
            <tr><th>{byMachine ? 'Machine' : 'Agent'}</th><th>Sign-in</th></tr>
          </thead>
          <tbody>
            {byMachine ? machines?.map((r) => (
              <tr key={r.id}>
                <td title={r.id}>{r.name || r.id}{!r.online && <div className="dim">offline</div>}</td>
                <Login
                  machine={r}
                  agentName={props.agent.name?.trim()}
                  report={props.unconfirmed ? undefined : homeLoginOf(r, props.agent)}
                />
              </tr>
            )) : props.machine.logins?.map((l) => {
              const name = props.agents?.find((a) => matchesHomeLogin(a, l))?.name?.trim();
              return (
                <tr key={`${l.agent}:${l.harness}`}>
                  <td title={l.agent}>
                    {name || <code>{l.agent}</code>}
                    <div className="dim">{harnessName(l.harness)}</div>
                  </td>
                  <Login machine={props.machine} agentName={name} report={props.unconfirmed ? undefined : l} />
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </InfoPart>
  );
};

const Login: React.FC<{
  machine: RunnerInfo;
  agentName?: string;
  report?: RunnerHomeLogin;
}> = ({ machine, agentName, report }) => {
  const login = homeLoginState(report);
  const where = machine.name || machine.id;
  return (
    <td>
      <span className={login === 'yes' ? 'ok' : login === 'no' ? 'bad' : 'dim'}>{login}</span>
      {report?.reason && <span className="dim"> · {reasonWords(report.reason)}</span>}
      {report?.home && <div className="dim">{report.home}</div>}
      {login === 'no' && report?.line?.trim() && (
        <>
          <div>
            Run as yourself on {where}{' '}
            <CopyButton key={report.line} text={report.line} label={`Copy sign-in command for ${agentName || report.agent} (${harnessName(report.harness)}) on ${where}`} />
          </div>
          <code className="home-line">{report.line}</code>
        </>
      )}
    </td>
  );
};
