import { afterEach, beforeEach } from 'vitest';

// A test that logs a warning or an error fails. A fake service that answers
// 404 for a route AgentBus has shows up here first ("Reading ... failed: not
// found"), as does a React update outside act(...). A test that expects a
// warning says so: vi.spyOn(console, 'warn') replaces this one for that test.
let logged: string[] = [];
const original = { warn: console.warn, error: console.error };

for (const level of ['warn', 'error'] as const) {
  console[level] = (...args: unknown[]) => {
    logged.push(`console.${level}: ${args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ')}`);
    original[level](...args);
  };
}

beforeEach(() => {
  logged = [];
});

afterEach(() => {
  if (logged.length === 0) return;
  const lines = logged;
  logged = [];
  throw new Error(`The test logged what it did not expect:\n${lines.join('\n')}`);
});
