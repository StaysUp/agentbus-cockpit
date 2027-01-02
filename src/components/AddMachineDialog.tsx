import React, { useEffect, useRef, useState } from 'react';
import type { RunnerInfo } from '../types';
import { INSTALL_LINE, joinLine, onlyHere } from '../data/joinLine';
import { Button, FieldLabel } from './Controls';
import { Dialog, DialogActions, DialogBody } from './Dialog';
import { CopyButton } from './Icons';
import { Loading, Notice, WithCode } from './Notice';
import { Said } from './Said';

// How long a join code works (POST /api/v0/runners/codes).
export const CODE_MS = 10 * 60_000;
// How long a machine that has joined may take to come online, before the window says
// that it does not run. The runner starts right after the join.
export const START_MS = 15_000;

interface AddMachineProps {
  // Where AgentBus is, as this browser reaches it.
  address: string;
  // Makes a code, for a machine AgentBus knows when one is named.
  makeCode: (machine?: string) => Promise<string>;
  // The machines now, as the cockpit follows them.
  runners: RunnerInfo[] | null | undefined;
  // A machine AgentBus knows, to join again. Absent: a new one.
  machine?: RunnerInfo;
  onClose: () => void;
}

// AddMachineDialog makes a join code and shows the one line to run on the machine.
// It says by itself when that machine has joined, and then when it is online. The code lets a machine in, so it is
// held here only, and is gone when the window closes.
export const AddMachineDialog: React.FC<AddMachineProps> = ({ address, makeCode, runners, machine, onClose }) => {
  const [name, setName] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  // Counts the codes asked for: only the last one's answer is shown.
  const asks = useRef(0);
  const ask = () => {
    const mine = ++asks.current;
    setCode(null);
    setError(null);
    setOver(false);
    makeCode(machine?.id).then(
      (c) => mine === asks.current && setCode(c),
      (err: Error) => mine === asks.current && setError(err.message),
    );
  };
  useEffect(() => {
    ask();
    return () => void asks.current++;
  }, []);
  useEffect(() => {
    if (!code) return;
    const t = setTimeout(() => setOver(true), CODE_MS);
    return () => clearTimeout(t);
  }, [code]);

  // The machines there were before this one.
  const [before, setBefore] = useState(runners);
  useEffect(() => {
    if (!before && runners) setBefore(runners);
  }, [before, runners]);
  const joined = before
    ? runners?.find((r) => {
        const was = before.find((b) => b.id === r.id);
        return machine ? r.id === machine.id && !!was && (r.enrolled !== was.enrolled || (r.online && !was.online)) : !was;
      })
    : undefined;

  // Whether it has had the time to come online, or was online and went.
  const [late, setLate] = useState(false);
  const joinedId = joined?.id;
  const online = !!joined?.online;
  useEffect(() => {
    setLate(false);
    if (!joinedId) return;
    const t = setTimeout(() => setLate(true), START_MS);
    return () => clearTimeout(t);
  }, [joinedId]);
  useEffect(() => {
    if (online) setLate(true);
  }, [online, joinedId]);

  // Keep focus on the name if the person is entering it while the code arrives.
  // Otherwise the line is ready to copy from the keyboard.
  const nameField = useRef<HTMLInputElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (code && document.activeElement !== nameField.current) line.current?.querySelector('button')?.focus();
  }, [code]);
  useEffect(() => {
    if (joined) done.current?.querySelector<HTMLElement>('.dlg-cancel')?.focus();
  }, [!!joined]);

  const again = (
    <Button kind="link" className="nd-link am-again" onClick={ask}>
      Make a new code
    </Button>
  );
  return (
    <Dialog title={machine ? `Add ${machine.name} again` : 'Add machine'} onClose={onClose} className="add-machine">
      <DialogBody>
        {!joined && (
          <>
            {!machine && (
              <label>
                <FieldLabel name="Name" optional />
                <input
                  ref={nameField}
                  name="name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Host name if left empty"
                  autoComplete="off"
                />
              </label>
            )}
            <div className="nd-field" ref={line}>
              <FieldLabel name={machine ? `Run this on ${machine.name}` : 'Run this on the machine'} />
              {error ? (
                <Notice kind="error">
                  {error} {again}
                </Notice>
              ) : over ? (
                <span className="nd-note am-over">This code has run out. {again}</span>
              ) : code ? (
                <>
                  <CommandToCopy text={joinLine(address, code, machine ? '' : name)} label="Copy the line that adds the machine" />
                  <span className="nd-note">The code in it works once, for 10 minutes. {again}</span>
                  <span className="nd-note">Keep that terminal open: closing it disconnects the machine.</span>
                </>
              ) : (
                <Loading />
              )}
              {onlyHere(address) && (
                <Notice kind="warn" className="am-here">
                  <WithCode text={`Only this computer can reach \`${address}\`. To add another one, open this page at an address that it can reach.`} />
                </Notice>
              )}
            </div>
            <div className="nd-field">
              <FieldLabel name="No AgentBus on it yet? Run this first" />
              <CommandToCopy text={INSTALL_LINE} label="Copy the line that installs AgentBus" />
            </div>
          </>
        )}
        <div role="status" className="am-state">
          {joined ? <Joined machine={joined} late={late} /> : code && !over ? <span className="dim">Waiting for the machine…</span> : null}
        </div>
      </DialogBody>
      <div ref={done} className="nd-foot">
        {joined ? (
          <DialogActions cancel="Done">
            {!machine && (
              <Button
                kind="secondary"
                className="am-another"
                onClick={() => {
                  setBefore(runners);
                  setName('');
                  ask();
                }}
              >
                Add another
              </Button>
            )}
          </DialogActions>
        ) : (
          <DialogActions />
        )}
      </div>
    </Dialog>
  );
};

// What is true of a machine that has joined: a moment later its runner is online, unless
// it was only added. Then AgentBus says what to run on it.
const Joined: React.FC<{ machine: RunnerInfo; late: boolean }> = ({ machine: m, late }) =>
  m.online ? <>{m.name} has joined and is online.</> : late && m.not_running ? <Said text={m.not_running} /> : <>{m.name} has joined. It is not online yet.</>;

// A command, whole, to read and to copy.
const CommandToCopy: React.FC<{ text: string; label: string }> = ({ text, label }) => (
  <div className="am-line">
    <code className="cs-code">{text}</code>
    <CopyButton text={text} label={label} onScreen />
  </div>
);

// NoMachines says, in a form, that nothing can run its work yet, and leads to Add machine.
export const NoMachines: React.FC<{ onAdd: () => void }> = ({ onAdd }) => (
  <span className="nd-note no-machines">
    No machine to run it yet.{' '}
    <Button kind="link" className="nd-link" onClick={onAdd}>
      Add machine
    </Button>
  </span>
);
