import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DataSource, HeldApproval, ApprovalDecision } from '../types';
import { ApprovalCard } from './ApprovalCard';
import { noteAttention } from '../utils/tabAttention';

// How often to re-read the commands waiting for a person.
const POLL_MS = 2000;

// The commands waiting for a person, as cards. It polls GET /api/v0/approvals
// and shows one card per held reply; after an answer it reads again (the
// answered one leaves, and after Allow the continuation turn appears in the
// session). A source without the approvals routes shows nothing.
export const ApprovalsPanel: React.FC<{
  dataSource: DataSource;
  sessionId?: string;
}> = ({ dataSource, sessionId }) => {
  const [approvals, setApprovals] = useState<HeldApproval[]>([]);
  const list = dataSource.listApprovals;
  const decideFn = dataSource.decideApproval;
  // The approvals already seen: one that is new while the tab is hidden counts
  // in the tab title. The first read only fills it.
  const seen = useRef<Set<string> | null>(null);
  // Reads can overlap (a slow one while the next poll starts): only the newest
  // one's answer counts, so an old answer cannot clear what was counted.
  const readNo = useRef(0);

  const reload = useCallback(async () => {
    if (!dataSource.listApprovals) return;
    const mine = ++readNo.current;
    try {
      const got = await dataSource.listApprovals();
      if (mine !== readNo.current) return;
      if (got) {
        if (seen.current) {
          for (const a of got) if (!seen.current.has(a.id)) noteAttention();
        }
        seen.current = new Set(got.map((a) => a.id));
        setApprovals(got);
      }
    } catch {
      // Keep the last list; the next poll retries.
    }
  }, [dataSource]);

  useEffect(() => {
    if (!list) return;
    reload();
    const id = setInterval(reload, POLL_MS);
    return () => clearInterval(id);
  }, [list, reload]);

  if (!list || !decideFn) return null;
  const shown = sessionId ? approvals.filter((a) => a.session === sessionId) : approvals;
  if (shown.length === 0) return null;

  const answer = async (id: string, decision: ApprovalDecision) => {
    await dataSource.decideApproval!(id, decision);
    reload();
  };

  return (
    <div className="ask-panel" aria-label="Commands to approve">
      {shown.map((a) => (
        <ApprovalCard key={a.id} approval={a} decide={answer} />
      ))}
    </div>
  );
};
