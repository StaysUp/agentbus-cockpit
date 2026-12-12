// Read routes of the AgentBus API, as the service serves them, for the fake
// services the tests stub fetch with. Each fake keeps its own events; these
// turn them into the replies AgentBus sends, so a fake does not answer 404
// for a route the real service has (see agentbus api/routes.go).
import { buildTurns } from '../data/turns';
import { CockpitEvent } from '../types';

// GET /api/v0/sessions/{id}/events (agentbus api/api.go sessionEvents): the
// session's events, oldest first. With turn, only that turn's events in the
// session; with kind and no turn, only events of those kinds (comma
// separated); with neither, all of them. One page: next_after is null.
export function sessionEventsReply(
  session: string,
  events: CockpitEvent[],
  query: URLSearchParams,
  store = 'st_1'
): { store: string; events: CockpitEvent[]; next_after: null } {
  const own = events.filter((e) => e.session === session).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  let list = own;
  if (query.has('turn')) {
    const turn = query.get('turn');
    list = own.filter((e) => e.turn === turn);
  } else if (query.has('kind')) {
    const kinds = (query.get('kind') ?? '').split(',');
    list = own.filter((e) => kinds.includes(e.kind));
  }
  return { store, events: list, next_after: null };
}

// GET /api/v0/turns/{id} (agentbus api/turnview.go getTurn, OneTurn): the
// one turn with its whole prompt and reply, or null when no session holds
// it (the service answers 404). With session, only that session is looked in.
export function oneTurnReply(
  turnId: string,
  eventsBySession: Record<string, CockpitEvent[]>,
  query: URLSearchParams,
  seq: number,
  store = 'st_1'
): { store: string; seq: number; turn: Record<string, unknown> } | null {
  const named = query.get('session');
  for (const s of named ? [named] : Object.keys(eventsBySession)) {
    const t = buildTurns(s, eventsBySession[s] ?? []).find((x) => x.id === turnId);
    if (!t) continue;
    return {
      store,
      seq,
      turn: {
        id: t.id,
        session: s,
        state: t.state,
        started_seq: t.startedSeq,
        prompt: t.detail!.rawPrompt ?? '',
        reply: t.detail!.agentResponse,
        model: t.model,
        model_calls: t.modelCalls,
      },
    };
  }
  return null;
}
