// One request/response call to AgentBus, with a time limit. A service that
// takes the connection and never answers would otherwise leave a poll, a
// dialog or a reconnect waiting forever with nothing on the screen. After
// REQUEST_TIMEOUT_MS the request is aborted and the promise rejects with words
// the screen can show. The caller's own signal still cancels it as before.
//
// Not for the long-lived event stream (GET /api/v0/events), which stays open
// on purpose and has its own idle limit.

export const REQUEST_TIMEOUT_MS = 30_000;

export function noAnswer(ms: number = REQUEST_TIMEOUT_MS): string {
  return `AgentBus did not answer within ${ms / 1000} seconds.`;
}

export function request(input: string, init: RequestInit = {}, ms: number = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const outer = init.signal;
  const forward = () => controller.abort(outer!.reason);
  if (outer) {
    if (outer.aborted) controller.abort(outer.reason);
    else outer.addEventListener('abort', forward, { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(noAnswer(ms));
      err.name = 'TimeoutError';
      controller.abort(err);
      reject(err);
    }, ms);
  });
  // The race rejects even when fetch ignores the abort.
  return Promise.race([fetch(input, { ...init, signal: controller.signal }), timedOut]).finally(() => {
    clearTimeout(timer);
    outer?.removeEventListener('abort', forward);
  });
}
