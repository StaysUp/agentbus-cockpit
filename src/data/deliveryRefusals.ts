import { CockpitEvent, DeliveryRefusal, Turn } from '../types';

export const DELIVERY_REFUSED_KIND = 'delivery.refused';

// A session-level delivery.refused event as a DeliveryRefusal; null for any
// other event or one missing its id, session or reason.
export function deliveryRefusal(e: CockpitEvent): DeliveryRefusal | null {
  if (e.kind !== DELIVERY_REFUSED_KIND) return null;
  if (typeof e.id !== 'string' || !e.id) return null;
  if (typeof e.session !== 'string' || !e.session) return null;
  const err = typeof e.error === 'string' ? e.error.trim() : '';
  if (!err) return null;
  const origin = e.origin as { session?: unknown; turn?: unknown } | undefined;
  return {
    id: e.id,
    sessionId: e.session,
    time: typeof e.time === 'string' ? e.time : '',
    error: err,
    originSession: typeof origin?.session === 'string' && origin.session ? origin.session : undefined,
    originTurn: typeof origin?.turn === 'string' && origin.turn ? origin.turn : undefined,
  };
}

// list with item added once per event id, oldest first. Returns list itself
// when that id is already held.
export function addDeliveryRefusal(list: DeliveryRefusal[] | undefined, item: DeliveryRefusal): DeliveryRefusal[] {
  const cur = list ?? [];
  if (cur.some((r) => r.id === item.id)) return cur;
  return [...cur, item].sort((a, b) => ms(a.time) - ms(b.time));
}

// Where each refusal goes in the conversation: after the last turn that
// started at or before its time. Index -1 is before the first turn.
export function refusalsAfter(turns: Turn[], refusals: DeliveryRefusal[]): Map<number, DeliveryRefusal[]> {
  const out = new Map<number, DeliveryRefusal[]>();
  for (const r of refusals) {
    const at = ms(r.time);
    let slot = -1;
    for (let i = 0; i < turns.length; i++) {
      if (ms(turns[i].startedAt) <= at) slot = i;
    }
    const list = out.get(slot);
    if (list) list.push(r);
    else out.set(slot, [r]);
  }
  return out;
}

function ms(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}
