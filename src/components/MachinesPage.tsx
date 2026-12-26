import React from 'react';
import type { FootProps } from './ColumnFoot';
import { ColHead, PageFrame } from './PageFrame';
import { useHash } from '../page';
import { MachinesProps, useMachines } from './MachinesTab';

// The Machines page (/machines): what runs turns, and what is waiting to run.
// Not a setting, so not in Settings. Two views, each at its own address:
// Machines (/machines), the machines with each one's turns at once on its row
// and the picked machine beside them; Queue (/machines#queue), the turns
// waiting and running.

type View = 'machines' | 'queue';
const viewOf = (hash: string): View => (hash === '#queue' ? 'queue' : 'machines');
const VIEWS: [View, string][] = [
  ['machines', 'Machines'],
  ['queue', 'Queue'],
];

interface MachinesPageProps extends FootProps {
  // The machines and the queue. Absent: a source without runners.
  machines?: MachinesProps;
}

export const MachinesPage: React.FC<MachinesPageProps> = ({ machines, ...foot }) => {
  const [hash, setHash] = useHash();
  const view = viewOf(hash);
  const mv = useMachines(machines);

  const list = VIEWS.map(([v, name]) => {
    const to = v === 'queue' ? '#queue' : '';
    return { id: v, name, href: `/machines${to}`, on: view === v, open: () => setHash(to) };
  });

  let main: React.ReactNode;
  let side: React.ReactNode;
  if (view === 'queue') {
    main = (
      <>
        <ColHead title="Queue" />
        <div className="colbody pg-body">{machines ? mv.queue : <p className="empty">This service keeps no queue.</p>}</div>
      </>
    );
  } else {
    main = (
      <>
        <ColHead title="Machines" />
        <div className="colbody pg-body">{machines ? mv.list : <p className="empty">This service keeps no machines.</p>}</div>
      </>
    );
    side = mv.detail;
  }

  return (
    <PageFrame
      {...foot}
      title="Machines"
      current="machines"
      list={list}
      main={main}
      side={side}
    />
  );
};
