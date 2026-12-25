import React, { useState } from 'react';
import { daysOf, OLD_AFTER_DAYS, oldAfterDays, setOldAfterDays } from '../data/oldSession';
import type { FootProps } from './ColumnFoot';
import { SaveReset } from './Controls';
import { Notice } from './Notice';
import { PageFrame } from './PageFrame';

// The Settings page (/settings): how this cockpit looks and works, kept in this
// browser. No value of AgentBus is set here: what an agent may do is its key's
// lines, on the API keys page.
export const SettingsPage: React.FC<FootProps> = (foot) => {
  const [stored, setStored] = useState(oldAfterDays);
  const [text, setText] = useState(String(stored));
  const [error, setError] = useState<string | null>(null);
  const days = daysOf(text);
  const save = () => {
    if (days === null) return;
    try {
      setOldAfterDays(days);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setError(null);
    setStored(days);
    setText(String(days));
  };
  const why = days === null ? 'A whole number, 1 or more.' : error;
  return (
    <PageFrame
      {...foot}
      title="Settings"
      current="settings"
      action={<SaveReset dirty={text !== String(stored)} canSave={days !== null} onSave={save} onReset={() => setText(String(stored))} />}
      main={
        <div className="pg-ctl" data-key="old-after-days">
          <span className="pg-ctl-n">Mark a session as old after</span>
          <span className="pg-note">The Sessions list shows a clock on one with no activity for this long.</span>
          <span className="pg-num-in">
            <input
              type="text"
              inputMode="numeric"
              name="old-after-days"
              className="pg-num"
              aria-label="Mark a session as old after"
              value={text}
              placeholder={String(OLD_AFTER_DAYS)}
              onChange={(e) => setText(e.target.value)}
            />
            <span className="pg-unit">days</span>
          </span>
          {why && (
            <Notice kind="error" inline>
              {why}
            </Notice>
          )}
        </div>
      }
    />
  );
};
