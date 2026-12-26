// The recorded sessions (testdata/sessions-v0.jsonl) are for development and
// tests only. A production build leaves them out: import.meta.env.DEV is
// false there, so the import below is never reached and Vite does not bundle
// the file. They are two real sessions, names and emails replaced, but still
// someone's work: nothing a person who installs the cockpit should be sent.
export const HAS_RECORDED = import.meta.env.DEV;

// The recording's text. In a production build there is none.
export function loadRecorded(): Promise<string> {
  return import.meta.env.DEV
    ? import('../../testdata/sessions-v0.jsonl?raw').then((m) => m.default)
    : Promise.reject(new Error('This build has no recorded data.'));
}
