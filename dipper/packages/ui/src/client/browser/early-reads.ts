// The reads index.html asks for while the page's code still downloads. The page asks for the same
// things once it draws, and its first request for each takes the answer that is already coming.

declare global {
  /** Each answer on its way, by its command's path and the request's body. */
  var dipperReads: Map<string, Promise<Response>> | undefined;
}

/**
 * How long after the page's code starts an answer may still be taken. A page asks for all of them
 * as it draws. One it left, as when someone must sign in first, must not be shown later as current.
 */
const TAKEN_WITHIN_MS = 5000;

/** The answer index.html already asked for. It is given once, so a later request reads again. */
export function takeEarlyRead(path: string, body: unknown): Promise<Response> | undefined {
  const key = `${path} ${String(body)}`;
  const answer = globalThis.dipperReads?.get(key);
  globalThis.dipperReads?.delete(key);
  return answer;
}

/** Drops what the page hasn't taken soon after its code starts. */
export function endEarlyReads(): void {
  window.setTimeout(() => {
    globalThis.dipperReads = undefined;
  }, TAKEN_WITHIN_MS);
}
