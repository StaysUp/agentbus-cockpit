import { refusalWords } from './apiKeys';

// A workspace whose turn job has not ended yet: control does not hold the
// turn's changes, so the preview (GET /api/v0/workspaces/{id}/changes) and a
// whole-workspace apply answer 409, and the error says the turn is not ready.
// That means "still coming", not a failure: the cockpit reads again on the
// turn's turn.ended. Matched on the status and the word "ready", since the
// API's words are its own and may change around that word.
export function turnNotReady(err: unknown): boolean {
  const e = err as { status?: unknown; message?: unknown } | null;
  return !!e && e.status === 409 && typeof e.message === 'string' && /\bready\b/i.test(e.message);
}

// The error a refused request throws: the API's words, with its status kept
// so turnNotReady can tell a 409 from other refusals.
export function statusError(message: string, status: number): Error {
  return Object.assign(new Error(message), { status });
}

// The API's own words for a refusal, with the key's line that refused it; else
// the body's text, else `none` (the cockpit's plain words for an answer with no
// body), else the status.
export async function apiError(res: Response, none?: string): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const words = refusalWords(JSON.parse(text));
    if (words) return words;
  } catch {
    // Not JSON: use the text.
  }
  return text.trim() || none || `agentbus answered ${res.status}`;
}
