import React from 'react';
import { NextStep as Step } from '../data/nextStep';
import { SESSION } from '../words';
import { Button } from './Controls';
import { HintIcon } from './Icons';
import { Notice } from './Notice';

// Component for onboarding logic. Displays the next step as a hint, with the button that performs it

export const NextStep: React.FC<{
  step: Step;
  onConnect?: (agentId: string) => void;
  onNewSession?: (agentId?: string) => void;
}> = ({ step, onConnect, onNewSession }) => {
  let text: string;
  let label: string;
  let act: (() => void) | undefined;
  switch (step.kind) {
    case 'connect':
      text = `Connect ${step.agent.name} to start a ${SESSION}.`;
      label = 'Connect';
      act = onConnect && (() => onConnect(step.agent.id));
      break;
    default:
      text = `Start a ${SESSION}: pick a folder and send a first message.`;
      label = `New ${SESSION}`;
      act = onNewSession && (() => onNewSession(step.agent?.id));
  }
  return (
    <Notice kind="hint" className="next-step">
      <HintIcon />
      <span className="next-step-text">{text}</span>
      {act && (
        <Button kind="secondary" small className="next-step-go" onClick={act}>
          {label}
        </Button>
      )}
    </Notice>
  );
};
