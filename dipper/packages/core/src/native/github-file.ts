// The one place that reads files from GitHub's releases.
import type { IncomingMessage } from "node:http";
import { get } from "node:https";

export interface Reply {
  readonly status: number;
  readonly body: AsyncIterable<unknown>;
}

const REDIRECTS = 3;

/** Opens a file of a release, which GitHub sends on to its storage. Never reads over plain HTTP. */
export async function openFile(url: string, signal: AbortSignal, left = REDIRECTS): Promise<Reply> {
  const reply = await new Promise<IncomingMessage>((resolve, reject) => {
    get(url, { signal, headers: { "user-agent": "dipper" } }, resolve).once("error", (error) => {
      // Node tries each of a host's addresses, and its error for them all has no message.
      const reason = "code" in error ? String(error.code) : error.message;
      reject(new Error(`GitHub can't be reached (${reason}).`, { cause: error }));
    });
  });
  const { statusCode: status = 0, headers } = reply;
  if (headers.location !== undefined && status >= 300 && status < 400 && left > 0) {
    reply.destroy();
    return openFile(new URL(headers.location, url).href, signal, left - 1);
  }
  return { status, body: reply };
}
