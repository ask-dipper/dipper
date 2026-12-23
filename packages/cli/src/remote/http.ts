// The CLI's one HTTP client, for Dipper servers only. It never follows a redirect, since the
// request carries a credential that must reach no other address, and it sends plain HTTP only to
// this machine. node:http makes both the default, and streams a reply of any size.
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Socket } from "node:net";
import { ServerError } from "./errors.ts";

/** How long an address may take to accept a connection. The reply itself may take minutes. */
const CONNECT_MS = 15_000;

/** The longest reply read into memory. A CSV of any size goes to a file instead. */
const LONGEST_TEXT = 256 * 1024 * 1024;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Whether the address is this machine. */
export const isLoopback = (url: URL): boolean => LOOPBACK.has(url.hostname);

interface HttpCall {
  readonly method: "GET" | "POST";
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: AbortSignal | undefined;
}

export interface HttpReply {
  readonly status: number;
  readonly type: string;
  readonly headers: IncomingMessage["headers"];
  readonly body: IncomingMessage;
}

function refuseRedirect(url: URL, reply: IncomingMessage): ServerError | undefined {
  const status = reply.statusCode ?? 0;
  if (status < 300 || status >= 400) {
    return undefined;
  }
  const to = URL.parse(reply.headers.location ?? "", url.href)?.origin;
  const other = to === undefined || to === url.origin ? "another page" : to;
  return new ServerError(
    "unexpected",
    `${url.origin} sent the CLI on to ${other}, where it doesn't send your sign-in. If Dipper has moved there, run dipper login with that address.`,
  );
}

/** Ends an attempt to connect that takes too long, without limiting how long the reply takes. */
function limitConnecting(socket: Socket, secure: boolean, stop: () => void): void {
  if (!socket.connecting) {
    return;
  }
  const timer = setTimeout(stop, CONNECT_MS);
  const clear = () => {
    clearTimeout(timer);
  };
  socket.once(secure ? "secureConnect" : "connect", clear);
  socket.once("close", clear);
}

/** Sends one request, and gives the reply once its headers are here. Throws a ServerError. */
export async function send(url: URL, call: HttpCall): Promise<HttpReply> {
  const secure = url.protocol === "https:";
  if (!secure && !isLoopback(url)) {
    throw new ServerError("unreachable", `${url.origin} isn't https, so the CLI sends it nothing.`);
  }
  const { method, body, signal } = call;
  const headers = { "accept-encoding": "identity", ...call.headers };
  return new Promise((resolve, reject) => {
    let connected = false;
    const sent = (secure ? httpsRequest : httpRequest)(
      url,
      { method, headers, ...(signal === undefined ? {} : { signal }) },
      (reply) => {
        const refusal = refuseRedirect(url, reply);
        if (refusal !== undefined) {
          reply.destroy();
          reject(refusal);
          return;
        }
        const type = reply.headers["content-type"] ?? "";
        resolve({ status: reply.statusCode ?? 0, type, headers: reply.headers, body: reply });
      },
    );
    sent.once("socket", (socket) => {
      connected = !socket.connecting;
      socket.once(secure ? "secureConnect" : "connect", () => {
        connected = true;
      });
      limitConnecting(socket, secure, () => {
        sent.destroy(new Error("it took too long to answer"));
      });
    });
    sent.once("error", (cause) => {
      reject(
        connected
          ? new ServerError("broken", `The connection to ${url.origin} broke.`, { cause })
          : new ServerError("unreachable", `Couldn't reach ${url.origin}: ${cause.message}.`, {
              cause,
            }),
      );
    });
    sent.end(body);
  });
}

/** The reply's pieces as they arrive. Throws a ServerError when it is cut short. */
export async function* piecesOf(url: URL, { body }: HttpReply): AsyncGenerator<Buffer> {
  try {
    for await (const chunk of body) {
      if (Buffer.isBuffer(chunk)) {
        yield chunk;
      }
    }
  } catch (cause) {
    throw new ServerError("broken", `The reply from ${url.origin} was cut short.`, { cause });
  }
  if (!body.complete) {
    throw new ServerError("broken", `The reply from ${url.origin} was cut short.`);
  }
}

/** The whole reply as text. */
export async function textOf(url: URL, reply: HttpReply): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of piecesOf(url, reply)) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (size > LONGEST_TEXT) {
      throw new ServerError(
        "unexpected",
        `The reply from ${url.origin} is too long to print. Save a file with --out <path>.`,
      );
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The reply as JSON, or undefined when it isn't JSON, such as a proxy's error page. */
export async function jsonOf(url: URL, reply: HttpReply): Promise<unknown> {
  const text = await textOf(url, reply);
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}
