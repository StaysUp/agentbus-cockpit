import { SessionSetup } from '../types';

// The messages typed and not accepted by the service when a sign-in ended
// under them (Cockpit.tsx): text still in a box, and a message whose send was
// refused or not answered. The connect screen shows them, and signing in again
// in this tab puts each back in its box. Each stays its own message: of two for
// one box, one goes back and the other is offered beside it (splitBack).
//
// They are held in this tab's sessionStorage, since a sign-in link
// (/?t=<code>) opened in this tab loads the page anew. A text may hold a
// secret someone pasted: it is stored only from the moment the sign-in ends
// until it is back in its box or dismissed.
export interface UnsentText {
  // Its own id. For one that was sent, the idempotency key it was sent with.
  id: string;
  // It was sent, and may be sent again under the same key, as the same request
  // (Again). maybe: no answer came, so it may have run.
  sent?: { agent?: string; maybe: boolean };
  // What it was for, in words: the session's title, or "a new session".
  title: string;
  text: string;
  // Its session; absent for the first message of a new one, which has setup.
  session?: string;
  // draft names that new session: two messages may be for the same one.
  setup?: { draft: string; req: SessionSetup; title?: string; workspace?: string };
}

// With the service it was for: it goes back only there.
export interface Unsent extends UnsentText {
  address: string;
}

const KEY = 'agentbus.unsent';

export function storeUnsent(list: Unsent[]): void {
  try {
    if (list.length > 0) sessionStorage.setItem(KEY, JSON.stringify(list));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Not stored: they are still on the screen.
  }
}

export function storedUnsent(): Unsent[] {
  try {
    const got: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    if (Array.isArray(got)) return got.filter((u): u is Unsent => typeof u?.text === 'string' && typeof u.address === 'string' && typeof u.title === 'string');
  } catch {
    // None that can be read.
  }
  return [];
}

// A message to send again under its own key: sent with the same text and agent
// it answers for the turn it already started, if it did, and never starts a
// second one. The service matches the key on every field, whichever of the
// person's API keys sends it (POST /api/v0/turns, idempotency_key).
export interface Again {
  key: string;
  prompt: string;
  agent?: string;
  maybe: boolean;
}

// What a failed send says about the message. No status: no answer was read,
// and after a 5xx part of it may be made, so it may have run. It keeps its key
// then, and when the sign-in was refused. After any other refusal the key may
// be spent: a turn refused once it was queued answers so to its key for good.
export interface SendFailure {
  maybe: boolean;
  sameKey: boolean;
}
export function sendFailure(err: unknown): SendFailure {
  const status = (err as { status?: unknown } | null)?.status;
  const maybe = typeof status !== 'number' || status >= 500;
  return { maybe, sameKey: maybe || status === 401 || status === 403 };
}

// What goes back to the boxes at a new sign-in, and what stays on offer. A box
// takes one text, its earliest, and one new session opens, the latest.
export function splitBack<T extends UnsentText>(list: T[]): { back: T[]; offer: T[] } {
  const open = list.filter((u) => u.setup).pop()?.setup?.draft;
  const filled = new Set<string>();
  const back = list.filter((u) => {
    const box = u.session ?? (u.setup?.draft === open ? open : undefined);
    if (box === undefined || filled.has(box)) return false;
    filled.add(box);
    return true;
  });
  return { back, offer: list.filter((u) => !back.includes(u)) };
}
