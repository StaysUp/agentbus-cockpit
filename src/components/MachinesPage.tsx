import React from 'react';
import type { FootProps } from './ColumnFoot';
import { NewButton } from './Controls';
import { ColHead, PageFrame } from './PageFrame';
import { useHash } from '../page';
import { MachinesProps, useMachines } from './MachinesTab';

// The Machines page (/machines): what runs turns, and what is waiting to run.
// Two views, each at its own address:
// Machines (/machines), the machines with each one's turns at once on its row
// and the picked machine beside them; Turns (/machines#turns), the turns
// waiting and running. It was called Queue: a link to /machines#queue opens it.

type View = 'machines' | 'turns';
const viewOf = (hash: string): View => (hash === '#turns' || hash === '#queue' ? 'turns' : 'machines');
const VIEWS: [View, string][] = [
  ['machines', 'Machines'],
  ['turns', 'Turns'],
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
    const to = v === 'turns' ? '#turns' : '';
    return { id: v, name, href: `/machines${to}`, on: view === v, open: () => setHash(to) };
  });

  let main: React.ReactNode;
  let side: React.ReactNode;
  if (view === 'turns') {
    main = (
      <>
        <ColHead title="Turns" />
        <div className="colbody pg-body">{machines ? mv.queue : <p className="empty">This service keeps no turns.</p>}</div>
      </>
    );
  } else {
    main = (
      <>
        <ColHead title="Machines" action={machines?.onAdd && <NewButton label="Add machine" className="add-machine-new" onClick={() => machines.onAdd!()} />} />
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
