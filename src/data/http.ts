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
  // The race rejects even when fetch ignores the abort. fetch settles at the
  // headers, so the body is read inside the race too: a body that stalls
  // after the headers meets the same limit, and the caller's cancel still
  // stops it.
  const read = (res: Response) => buffered(res, controller.signal);
  return Promise.race([fetch(input, { ...init, signal: controller.signal }).then(read), timedOut]).finally(() => {
    clearTimeout(timer);
    outer?.removeEventListener('abort', forward);
  });
}

// The body broke off after the status and headers came: not the time limit
// and not a cancel. It keeps them, so a caller whose answer is in the status
// and headers can still read it (answerOf).
export class BodyError extends Error {
  readonly status: number;
  readonly headers: Headers;
  constructor(res: Response, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'BodyError';
    this.status = res.status;
    this.headers = res.headers;
  }
}

// For request(...).catch(answerOf): a body that broke off becomes the answer
// with no body, its status and headers kept. Any other failure throws on.
export function answerOf(err: unknown): Response {
  if (err instanceof BodyError) return new Response(null, { status: err.status, headers: err.headers });
  throw err;
}

// The answer with its whole body read. A status that has no body (204, 304)
// keeps none.
async function buffered(res: Response, signal: AbortSignal): Promise<Response> {
  const body = await res.arrayBuffer().catch((err: unknown) => {
    if (signal.aborted) throw err;
    throw new BodyError(res, err);
  });
  const init = { status: res.status, statusText: res.statusText, headers: res.headers };
  return new Response(NO_BODY.has(res.status) ? null : body, init);
}

const NO_BODY = new Set([101, 204, 205, 304]);
