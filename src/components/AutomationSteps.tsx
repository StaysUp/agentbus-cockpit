import React from 'react';
import { AutomationFile, stepWords, waitWords } from '../data/automations';
import { Row, Rows } from './Row';

// The steps of an automation's file, in the detail of one and in the plan of one
// to add: what each does, with the inputs given, and after which it starts.
export const AutomationSteps: React.FC<{ of: AutomationFile; given: Record<string, unknown>; titleOf: (automation: string) => string; agentOf?: (agent: string) => string }> = ({ of, given, titleOf, agentOf }) => {
  const steps = of.steps ?? [];
  return (
    <Rows label="Steps" className="auto-steps">
      {steps.map((s, i) => (
        // Two of a file that is refused can have one id.
        <Row key={i} data-step={s.id} name={s.id} line={stepWords(s, given, titleOf, agentOf)} data={[waitWords(steps, i)]} />
      ))}
    </Rows>
  );
};
