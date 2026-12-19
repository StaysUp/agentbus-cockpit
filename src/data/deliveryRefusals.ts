import { CockpitEvent, Turn } from '../types';

// Session-level delivery.refused events: AgentBus records one in the receiving
// session when a reply cannot be delivered (for instance, because the cost cap
// stopped it). They carry no turn id and sit between turns in the conversation.
export const DELIVERY_REFUSED_KIND = 'delivery.refused';

export interface DeliveryRefusal {
  id: string;
  sessionId: string;
  time: string;
  error: string;
}

// A delivery.refused event as a DeliveryRefusal; null for any other event.
export function deliveryRefusal(e: CockpitEvent): DeliveryRefusal | null {
  if (e.kind !== DELIVERY_REFUSED_KIND || !e.id || !e.session) return null;
  const raw = typeof e.error === 'string' && e.error.trim() !== ''
    ? e.error.trim()
    : typeof e.reason === 'string' && e.reason.trim() !== ''
      ? e.reason.trim()
      : 'Delivery was refused.';
  return {
    id: e.id,
    sessionId: e.session,
    time: e.time,
    error: raw,
  };
}

// Add a refusal once per event id, keeping the list oldest-first.
export function addDeliveryRefusal(
  list: DeliveryRefusal[] | undefined,
  item: DeliveryRefusal,
): DeliveryRefusal[] {
  const cur = list ?? [];
  if (cur.some((r) => r.id === item.id)) return cur;
  return [...cur, item].sort((a, b) => ms(a.time) - ms(b.time));
}

// Where each refusal goes in the conversation: after the last turn that started
// at or before its time. Index -1 is before the first turn.
export function refusalsAfter(
  turns: Turn[],
  refusals: DeliveryRefusal[],
): Map<number, DeliveryRefusal[]> {
  const out = new Map<number, DeliveryRefusal[]>();
  for (const r of refusals) {
    const at0 = ms(r.time);
    let at = -1;
    for (let i = 0; i < turns.length; i++) {
      if (turns[i].startedAt && ms(turns[i].startedAt) <= at0) at = i;
    }
    out.set(at, [...(out.get(at) ?? []), r]);
  }
  return out;
}

function ms(t: string): number {
  const n = Date.parse(t);
  return Number.isNaN(n) ? 0 : n;
}
