import { Answer, CockpitEvent } from '../types';

// When Claude Code compacts its history in the middle of a turn, it asks the
// model for a summary. That reply ends like an answer, so the record holds a
// turn.completed for it and the API lists it among the turn's replies. It is
// not something the agent said to the person.
//
// Two signs together say a reply is that summary, and neither alone does:
//   - its shape: it opens with <summary>, after an optional <analysis>. A
//     reply to the person can open with that tag too.
//   - the record: a later call of the turn carries history.compacted, with no
//     newer summary between the two. It need not be the next call: Claude Code
//     can prepare the summary ahead and work on until its context is full.
//     Services before 0.6.16 also stored that event on calls nothing had
//     compacted, and every service stores it on each call after a compaction,
//     not only on the first.
// Codex's compaction ends no turn, so it never is an answer.

const OPENING = /^\s*(?:<analysis>[\s\S]*?<\/analysis>\s*)?<summary>/;

// The summary inside a reply of that shape, without its tags and its
// analysis; undefined for any other reply.
export function summaryText(text: string): string | undefined {
  const open = OPENING.exec(text);
  if (!open) return undefined;
  // The summary's own closing tag ends a line, and is the last that does. Its
  // text can quote one.
  const inner = text.slice(open[0].length).replace(/^([\s\S]*)<\/summary>[ \t]*(?=\n|$)/, '$1').trim();
  return inner === '' ? undefined : inner;
}

// Whether the turn's history was compacted after the answer completed at
// `time`, and that answer is the last summary before it. False also while
// that has not happened yet: the event can still come. events are one turn's,
// in the record's order.
export function compactedAfter(events: CockpitEvent[], time: string): boolean {
  // The same instant, not the same text: an event's time has the service's own
  // offset, a reply's is in UTC.
  const instant = Date.parse(time);
  const exchange = events.find((e) => e.kind === 'turn.completed' && e.exchange && Date.parse(e.time) === instant)?.exchange;
  // A side call runs beside the agent's own line: it carries no history of it.
  const calls = events.filter((e) => e.kind === 'model.requested' && !e.side && !e.probe).map((e) => e.exchange);
  const at = exchange ? calls.indexOf(exchange) : -1;
  if (at < 0) return false;
  const compacted = new Set(events.filter((e) => e.kind === 'history.compacted').map((e) => e.exchange));
  const summaries = new Set(events.filter((e) => e.kind === 'model.responded' && summaryText(e.text ?? '') !== undefined).map((e) => e.exchange));
  const next = calls.slice(at + 1).find((call) => compacted.has(call) || summaries.has(call));
  return next !== undefined && compacted.has(next);
}

// The answers, each history summary among them marked with its text.
export function markSummaries(answers: Answer[], events: CockpitEvent[]): Answer[] {
  return answers.map((a) => {
    const summary = summaryText(a.text);
    return summary !== undefined && compactedAfter(events, a.time) ? { ...a, summary } : a;
  });
}
