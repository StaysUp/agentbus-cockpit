import React from 'react';
import { NextStep as Step } from '../data/nextStep';
import { harnessName, SESSION } from '../words';
import { Button } from './Controls';
import { HintIcon } from './Icons';
import { Notice } from './Notice';

// The first-run guidance: a clear heading, one short explanation and one
// action. The same component is used in the conversation and the mobile
// Sessions empty state, so both views give the same next step.
export const NextStep: React.FC<{
  step: Step;
  onAddAgent?: () => void;
  // Opens where the agent signs in: Machines for a plan, Secrets for a key.
  onSignIn?: (agentId: string) => void;
  onNewSession?: (agentId?: string) => void;
}> = ({ step, onAddAgent, onSignIn, onNewSession }) => {
  let title: string;
  let text: string;
  let label: string;
  let act: (() => void) | undefined;
  switch (step.kind) {
    case 'add-agent':
      title = 'Add your first agent.';
      text = 'An agent is a saved setup for a coding tool. It defines which model it uses and how it works in your project.';
      label = 'Add agent';
      act = onAddAgent;
      break;
    case 'sign-in': {
      const plan = step.agent.access === 'subscription';
      title = 'Finish setting up your agent.';
      text = plan
        ? `Sign in to ${harnessName(step.agent.harness)} on the machine that will run it.`
        : `Set the API key for ${step.agent.name} so it can run.`;
      label = plan ? 'Open Machines' : 'Set API key';
      act = onSignIn && (() => onSignIn(step.agent.id));
      break;
    }
    case 'machine-offline':
      title = 'Bring your machine online.';
      text = `Bring ${step.machines.join(', ')} online to run ${harnessName(step.agent.harness)}.`;
      label = 'Open Machines';
      act = onSignIn && (() => onSignIn(step.agent.id));
      break;
    default:
      title = 'Start your first session.';
      text = 'A session keeps the conversation and work for a task together. Pick a project folder, then tell the agent what you want to do.';
      label = 'New session';
      act = onNewSession && (() => onNewSession(step.agent?.id));
  }
  return (
    <Notice kind="hint" className="next-step">
      <HintIcon />
      <span className="next-step-copy">
        <strong className="next-step-title">{title}</strong>
        <span className="next-step-text">{text}</span>
      </span>
      {act && (
        <Button kind="secondary" small className="next-step-go" onClick={act}>
          {label}
        </Button>
      )}
    </Notice>
  );
};
