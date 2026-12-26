// The fetch that connections and MCP servers are reached with. Like web.read (proxy-reader.ts),
// every request goes through Smokescreen, the stack's outbound proxy, which refuses private and
// internal addresses: people type them, and an MCP server names those its sign-in uses. Only https.
import type { IncomingMessage } from "node:http";
import { Agent, request as httpsRequest } from "node:https";
import type { FetchLike } from "@modelcontextprotocol/client";
import { CommandError } from "../errors.ts";
import { USER_AGENT } from "./outside.ts";

const MAX_BYTES = 5_000_000;
const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const NO_BODY = new Set([204, 205, 304]);

/** Smokescreen sets this on its own answers: 407 for an address it refuses. */
const PROXY_ERROR = "x-smokescreen-error";
const REFUSED = 407;

const refusal = (host: string, status: unknown, cause?: unknown): CommandError =>
  new CommandError(
    "upstream",
    status === REFUSED
      ? `Dipper doesn't connect to ${host}: it is a private or internal address.`
      : `Dipper couldn't reach ${host}.`,
    { cause },
  );

/** Why a request failed below HTTP: the proxy is down or refused the tunnel, or it dropped. */
function failure(at: URL, error: Error): Error {
  const code = "code" in error ? error.code : undefined;
  if (code === "ERR_PROXY_TUNNEL") {
    return refusal(at.host, "statusCode" in error ? error.statusCode : undefined, error);
  }
  return code === "ECONNREFUSED"
    ? new CommandError(
        "upstream",
        "Dipper's outbound proxy isn't running, so it can't reach other tools.",
        { cause: error },
      )
    : error;
}

function headersOf(response: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, values] of Object.entries(response.headersDistinct)) {
    for (const value of values ?? []) {
      headers.append(name, value);
    }
  }
  return headers;
}

/** The body as it arrives, since a server may answer with a stream of events. */
function bodyOf(response: IncomingMessage): ReadableStream<Uint8Array<ArrayBuffer>> {
  // No encoding is set on the reply, so each chunk is a Buffer.
  const body: AsyncIterable<Buffer> = response;
  const chunks = body[Symbol.asyncIterator]();
  let size = 0;
  return new ReadableStream({
    pull: async (controller) => {
      const next = await chunks.next();
      if (next.done === true) {
        controller.close();
        return;
      }
      size += next.value.length;
      if (size > MAX_BYTES) {
        response.destroy();
        controller.error(
          new CommandError(
            "upstream",
            "The answer is over 5 MB, the most Dipper reads at once. Ask for less.",
          ),
        );
        return;
      }
      controller.enqueue(new Uint8Array(next.value));
    },
    cancel: () => {
      response.destroy();
    },
  });
}

/** What a request carries: its own headers, and who Dipper is unless it says so itself. */
export const sentHeaders = (asked: Request): Record<string, string> => ({
  "user-agent": USER_AGENT,
  ...Object.fromEntries(asked.headers),
  "accept-encoding": "identity",
});

async function send(at: URL, init: RequestInit | undefined, agent: Agent): Promise<Response> {
  // Request works out the body's bytes and its content type, as fetch would.
  const asked = new Request(at, init);
  const headers = sentHeaders(asked);
  const body = Buffer.from(await asked.arrayBuffer());
  const { signal } = asked;
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing = httpsRequest(at, { agent, method: asked.method, headers, signal }, resolve);
    outgoing.on("error", (error) => {
      reject(failure(at, error));
    });
    outgoing.end(body.length === 0 ? undefined : body);
  });
  const status = response.statusCode ?? 0;
  if (response.headers[PROXY_ERROR] !== undefined) {
    response.resume();
    throw refusal(at.host, status);
  }
  const empty = NO_BODY.has(status);
  if (empty) {
    response.resume();
  }
  return new Response(empty ? null : bodyOf(response), { status, headers: headersOf(response) });
}

/**
 * Where to go instead, for a plain read with no sign-in in it, as discovery makes. Any other
 * redirect is the caller's to refuse, so a token never follows one.
 */
function redirectOf(at: URL, response: Response, init: RequestInit | undefined): URL | undefined {
  const { method = "GET", redirect = "follow", headers } = init ?? {};
  const plain =
    method === "GET" && redirect === "follow" && !new Headers(headers).has("authorization");
  const location = response.headers.get("location");
  return plain && REDIRECTS.has(response.status) && location !== null
    ? new URL(location, at)
    : undefined;
}

/** Fetches through the outbound proxy at `proxyUrl`, and no other way. */
export function proxyFetch(proxyUrl: string): FetchLike {
  const agent = new Agent({ proxyEnv: { HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl } });
  return async (url, init) => {
    let at = new URL(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (at.protocol !== "https:") {
        throw new CommandError("upstream", `Dipper only connects over https, not to ${at.origin}.`);
      }
      const response = await send(at, init, agent);
      const next = redirectOf(at, response, init);
      if (next === undefined) {
        // As fetch says it. A Response made by hand has no address.
        return Object.defineProperty(response, "url", { value: at.href });
      }
      await response.body?.cancel();
      at = next;
    }
    throw new CommandError("upstream", `${at.host} redirected too many times.`);
  };
}
