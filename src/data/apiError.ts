import { refusalWords } from './apiKeys';

// The error a refused request throws: the API's words, with its status kept,
// so one refusal can be told from another.
export function statusError(message: string, status: number): Error {
  return Object.assign(new Error(message), { status });
}

// The API's own words for a refusal, with the key's line that refused it; else
// the body's text, else the status.
export async function apiError(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const words = refusalWords(JSON.parse(text));
    if (words) return words;
  } catch {
    // Not JSON: use the text.
  }
  return text.trim() || `agentbus answered ${res.status}`;
}
