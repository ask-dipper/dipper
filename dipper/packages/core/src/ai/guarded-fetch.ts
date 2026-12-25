// A fetch for addresses an admin typed. It looks a name up itself and checks every address it
// gets, then connects to those same addresses, so a name can't pass a check with one address and
// connect to another. It follows no redirect, which would send the key on to another address. It
// uses node:http and node:https, whose requests take a lookup, and never a proxy.
import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { CommandError } from "../errors.ts";
import { addressKind, hostOf, mayBePrivate } from "./network.ts";
import type { AiNetwork } from "../config.ts";

/** Dipper refused the address itself, so nothing was sent and asking again won't help. */
export class AddressRefused extends CommandError {
  constructor(message: string) {
    super("invalid_input", message);
  }
}

interface Address {
  readonly address: string;
  readonly family: number;
}

/** Every address a name has now. Tests pass a stand-in. */
export type Resolve = (host: string) => Promise<readonly Address[]>;

const resolveName: Resolve = async (host) => lookup(host, { all: true });

/**
 * What Dipper reads of a reply, since the providers' libraries keep all of an error, and all of a
 * line, in memory. An answer comes in short lines, so the longest real one stays far below both.
 */
const MAX_ERROR_BYTES = 64 * 1024;
const MAX_LINE_BYTES = 16 * 1024 * 1024;
const MAX_REPLY_BYTES = 256 * 1024 * 1024;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const NO_BODY = new Set([204, 205, 304]);

/** Headers that belong to one connection, which node:http writes itself. */
const OWN_HEADERS = [
  "accept-encoding",
  "connection",
  "content-length",
  "host",
  "transfer-encoding",
];

/** Refuses an address the policy doesn't allow. Plain http only ever goes to a private one. */
function checkAddress(address: string, url: URL, network: AiNetwork): void {
  const host = hostOf(url);
  const kind = addressKind(address);
  if (kind === "never" || (kind === "private" && !mayBePrivate(host, network))) {
    throw new AddressRefused(
      `Dipper doesn't send requests to ${host}, since it leads to a private or internal address.`,
    );
  }
  if (kind === "public" && url.protocol === "http:") {
    throw new AddressRefused(`Dipper sends requests to ${host} only over https.`);
  }
}

/** Refuses what the address alone shows, before anything is looked up. */
function checkUrl(url: URL, network: AiNetwork): void {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new AddressRefused("Dipper sends AI requests only over https.");
  }
  const host = hostOf(url);
  if (url.protocol === "http:" && !mayBePrivate(host, network)) {
    throw new AddressRefused(`Dipper sends requests to ${host} only over https.`);
  }
  // Node connects to an IP address without looking it up.
  if (isIP(host) !== 0) {
    checkAddress(host, url, network);
  }
}

/** The lookup node:http connects with: the name's addresses, all of them allowed, or an error. */
function guardedLookup(url: URL, network: AiNetwork, resolve: Resolve): LookupFunction {
  const checked = async (host: string): Promise<[Address, ...Address[]]> => {
    const [first, ...rest] = await resolve(host);
    if (first === undefined) {
      throw new Error(`${host} has no address.`);
    }
    for (const { address } of [first, ...rest]) {
      checkAddress(address, url, network);
    }
    return [first, ...rest];
  };
  return (host, options, callback) => {
    checked(host).then(
      (addresses) => {
        if (options.all === true) {
          callback(null, [...addresses]);
        } else {
          callback(null, addresses[0].address, addresses[0].family);
        }
      },
      (error: unknown) => {
        callback(error instanceof Error ? error : new Error("The lookup failed."), "");
      },
    );
  };
}

/** The promise's value, unless the signal fires first. */
async function unlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  const stopped = Promise.withResolvers<never>();
  const stop = () => {
    stopped.reject(asError(signal.reason));
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await Promise.race([promise, stopped.promise]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

function asError(reason: unknown): Error {
  return reason instanceof Error ? reason : new DOMException("The request stopped.", "AbortError");
}

/** Reads what the caller passed as fetch does, whatever shape it came in. */
function requestOf(...[input, init]: Parameters<typeof globalThis.fetch>): Request {
  try {
    // A body that streams needs `duplex`, which some callers leave out. The signal is followed
    // on its own (signalOf).
    return new Request(input, { ...init, signal: null, ...{ duplex: "half" } });
  } catch {
    // The parser's own error quotes the header it refuses, which may be the key.
    throw new TypeError(
      "Dipper couldn't make this request: its address, headers or body is wrong.",
    );
  }
}

/** The caller's own signal, not the copy a Request makes, which stops following it once collected. */
function signalOf(...[input, init]: Parameters<typeof globalThis.fetch>): AbortSignal {
  const given = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  return given ?? new AbortController().signal;
}

function headersOf(request: Request, body: Buffer | undefined): Record<string, string> {
  const headers = new Headers(request.headers);
  for (const name of OWN_HEADERS) {
    headers.delete(name);
  }
  if (!headers.has("user-agent")) {
    headers.set("user-agent", "dipper");
  }
  // Node's fetch unpacks a compressed reply, and node:https doesn't, so ask for a plain one.
  headers.set("accept-encoding", "identity");
  if (body !== undefined) {
    headers.set("content-length", String(body.byteLength));
  }
  return Object.fromEntries(headers);
}

const NEWLINE = 10;

/** Counts a reply's bytes, and throws once it is longer than any real answer. */
function replyMeter(): (chunk: Buffer) => void {
  let total = 0;
  let line = 0;
  return (chunk) => {
    const newline = chunk.lastIndexOf(NEWLINE);
    total += chunk.byteLength;
    line = newline === -1 ? line + chunk.byteLength : chunk.byteLength - newline - 1;
    if (line > MAX_LINE_BYTES || total > MAX_REPLY_BYTES) {
      throw new Error("The provider sent more than Dipper reads in one reply.");
    }
  };
}

/** The reply's chunks: the start of an error's, and all of an answer's unless it never ends. */
async function* chunksOf(reply: IncomingMessage, ok: boolean): AsyncGenerator<Buffer> {
  const source: AsyncIterable<Buffer> = reply;
  const meter = replyMeter();
  let room = MAX_ERROR_BYTES;
  // Leaving the loop closes the connection.
  for await (const chunk of source) {
    if (ok) {
      meter(chunk);
      yield chunk;
    } else {
      yield chunk.subarray(0, room);
      room -= chunk.byteLength;
      if (room <= 0) {
        return;
      }
    }
  }
}

/** The reply's bytes as they arrive. Stopping early closes the connection. */
function bodyOf(
  reply: IncomingMessage,
  { ok, signal }: { readonly ok: boolean; readonly signal: AbortSignal },
): ReadableStream<Uint8Array> {
  const chunks = chunksOf(reply, ok);
  return new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      try {
        const next = await chunks.next();
        if (next.done === true) {
          controller.close();
        } else {
          controller.enqueue(new Uint8Array(next.value));
        }
      } catch (error) {
        controller.error(signal.aborted ? asError(signal.reason) : error);
      }
    },
    cancel: () => {
      reply.destroy();
    },
  });
}

function replyHeaders(reply: IncomingMessage): Headers {
  const headers = new Headers();
  for (let at = 0; at + 1 < reply.rawHeaders.length; at += 2) {
    headers.append(reply.rawHeaders[at] ?? "", reply.rawHeaders[at + 1] ?? "");
  }
  return headers;
}

function responseOf(url: URL, reply: IncomingMessage, signal: AbortSignal): Response {
  const status = reply.statusCode ?? 0;
  if (REDIRECTS.has(status)) {
    throw new Error(`${hostOf(url)} redirects to another address, which Dipper doesn't follow.`);
  }
  if (!/^(?:identity)?$/iu.test(reply.headers["content-encoding"] ?? "")) {
    throw new Error(`${hostOf(url)} compressed its reply, though Dipper asked it not to.`);
  }
  const empty = NO_BODY.has(status);
  if (empty) {
    reply.resume();
  }
  const response = new Response(
    empty ? null : bodyOf(reply, { ok: status >= 200 && status < 300, signal }),
    {
      status,
      statusText: reply.statusMessage ?? "",
      headers: replyHeaders(reply),
    },
  );
  Object.defineProperty(response, "url", { value: url.href });
  return response;
}

async function send(
  url: URL,
  options: RequestOptions,
  body: Buffer | undefined,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const start = url.protocol === "https:" ? httpsRequest : httpRequest;
    const outgoing = start(url, options, resolve);
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

/**
 * fetch, for a provider that isn't on an address Dipper comes with: only over https, only to
 * addresses the policy allows, and with no redirect. Its failures read as fetch's do, but for
 * AddressRefused.
 */
export function guardedFetch(
  network: AiNetwork,
  { resolve = resolveName }: { readonly resolve?: Resolve } = {},
): typeof globalThis.fetch {
  return async (input, init) => {
    const request = requestOf(input, init);
    const signal = signalOf(input, init);
    const url = new URL(request.url);
    checkUrl(url, network);
    try {
      const body =
        request.body === null
          ? undefined
          : Buffer.from(await unlessAborted(request.arrayBuffer(), signal));
      const options: RequestOptions = {
        method: request.method,
        headers: headersOf(request, body),
        lookup: guardedLookup(url, network, resolve),
        // A connection of its own, so no request reuses one that was checked by other rules.
        agent: false,
        signal,
      };
      const reply = await send(url, options, body);
      try {
        return responseOf(url, reply, signal);
      } catch (error) {
        reply.destroy();
        throw error;
      }
    } catch (error) {
      if (signal.aborted) {
        throw asError(signal.reason);
      }
      if (error instanceof AddressRefused) {
        throw error;
      }
      throw new TypeError("fetch failed", { cause: error });
    }
  };
}
