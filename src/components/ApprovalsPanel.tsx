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
  // One read at a time: a slow read is not overtaken by the next poll, so
  // answers arrive in order and an old one cannot clear what was counted. An
  // answer asks for one more read after the one in flight, so the card it
  // answered leaves at once.
  const reading = useRef(false);
  const again = useRef(false);
  // Which source and mount a read belongs to: a read that comes back after the
  // panel left (or the source changed) is dropped, not shown or counted.
  const gen = useRef(0);

  const reload = useCallback(
    async (afterAnswer = false) => {
      if (!dataSource.listApprovals) return;
      if (reading.current) {
        if (afterAnswer) again.current = true;
        return;
      }
      reading.current = true;
      const mine = gen.current;
      try {
        const got = await dataSource.listApprovals();
        if (mine !== gen.current) return;
        if (got) {
          if (seen.current) {
            for (const a of got) if (!seen.current.has(a.id)) noteAttention();
          }
          seen.current = new Set(got.map((a) => a.id));
          setApprovals(got);
        }
      } catch {
        // Keep the last list; the next poll retries.
      } finally {
        if (mine === gen.current) {
          reading.current = false;
          if (again.current) {
            again.current = false;
            reload();
          }
        }
      }
    },
    [dataSource]
  );

  useEffect(() => {
    if (!list) return;
    // A new source starts a new baseline: its waiting commands are not new.
    seen.current = null;
    gen.current++;
    reading.current = false;
    again.current = false;
    reload();
    const id = setInterval(() => reload(), POLL_MS);
    return () => {
      clearInterval(id);
      gen.current++;
    };
  }, [list, reload]);

  if (!list || !decideFn) return null;
  const shown = sessionId ? approvals.filter((a) => a.session === sessionId) : approvals;
  if (shown.length === 0) return null;

  const answer = async (id: string, decision: ApprovalDecision) => {
    const mine = gen.current;
    await dataSource.decideApproval!(id, decision);
    // An answer that lands after the panel left, or the source changed, starts
    // no read.
    if (mine === gen.current) reload(true);
  };

  return (
    <div className="ask-panel" aria-label="Commands to approve">
      {shown.map((a) => (
        <ApprovalCard key={a.id} approval={a} decide={answer} />
      ))}
    </div>
  );
};
