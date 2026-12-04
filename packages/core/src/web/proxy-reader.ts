// The web reader web.read uses (concept/agent-runtime.md#untrusted-content). Every request goes to
// Smokescreen, the stack's outbound proxy, which looks up the host name itself and refuses private
// and internal addresses. This module never looks up or connects to a page's host: with the proxy
// down, a read fails. It uses node:http, whose agents take a proxy, and sends only a plain GET.
import { Agent as HttpAgent, request as httpRequest, type IncomingMessage } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { CommandError } from "../errors.ts";
import type { WebPage, WebReader } from "./reader.ts";
import { pageText } from "./page-text.ts";

/** How much of a page Dipper reads, and how long it waits. */
export interface WebLimits {
  /** For the whole read, redirects included. */
  readonly timeoutMs: number;
  /** Of the page as sent. The rest is never downloaded. */
  readonly maxBytes: number;
  /** Of the page's text, which is what the AI model reads. */
  readonly maxCharacters: number;
}

const LIMITS: WebLimits = { timeoutMs: 20_000, maxBytes: 2_000_000, maxCharacters: 60_000 };
const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** The header Smokescreen sets on its own answers: 407 for an address it refuses, 502 for one it can't reach. */
const PROXY_ERROR = "x-smokescreen-error";
const REFUSED = 407;

interface Agents {
  readonly http: HttpAgent;
  readonly https: HttpsAgent;
}

interface Reply {
  readonly response: IncomingMessage;
  readonly status: number;
}

function fail(message: string, cause?: unknown): never {
  throw new CommandError("upstream", message, { cause });
}

/** The proxy's own answer, in place of the page's. */
function proxyAnswer(url: string, status: unknown, cause?: unknown): CommandError {
  const message =
    status === REFUSED
      ? `Dipper doesn't read ${url}: it is a private or internal address.`
      : `Dipper couldn't reach ${url}.`;
  return new CommandError("upstream", message, { cause });
}

/** Sends one GET through the proxy, with no cookies, sign-in, or body. */
async function send(at: URL, agents: Agents, signal: AbortSignal): Promise<Reply> {
  const headers = {
    accept: "text/html, text/plain, application/json, */*;q=0.5",
    "user-agent": "Dipper",
  };
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing =
      at.protocol === "https:"
        ? httpsRequest(at, { agent: agents.https, signal, headers }, resolve)
        : httpRequest(at, { agent: agents.http, signal, headers }, resolve);
    outgoing.on("error", reject);
    outgoing.end();
  });
  return { response, status: response.statusCode ?? 0 };
}

/** The reply's first `maxBytes` bytes, and whether it had more. */
async function bodyOf(
  response: IncomingMessage,
  maxBytes: number,
): Promise<{ readonly bytes: Buffer; readonly cut: boolean }> {
  const chunks: Buffer[] = [];
  let size = 0;
  // No encoding is set on the reply, so each chunk is a Buffer.
  const body: AsyncIterable<Buffer> = response;
  for await (const chunk of body) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > maxBytes) {
      response.destroy();
      break;
    }
  }
  return { bytes: Buffer.concat(chunks).subarray(0, maxBytes), cut: size > maxBytes };
}

/** The bytes as text, in the character set the reply names, or UTF-8. */
function decoded(bytes: Buffer, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/iu.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch (error) {
    // A character set Node doesn't know. UTF-8 reads most pages, and marks what it can't.
    if (error instanceof RangeError) {
      return new TextDecoder().decode(bytes);
    }
    throw error;
  }
}

/** The page a successful reply holds, cut to the limits. */
async function pageOf(at: URL, response: IncomingMessage, limits: WebLimits): Promise<WebPage> {
  const contentType = response.headers["content-type"] ?? "";
  const { bytes, cut } = await bodyOf(response, limits.maxBytes);
  const text = pageText(decoded(bytes, contentType), contentType, at);
  if (text === undefined) {
    return fail(`${at.href} isn't a page of text (${contentType.split(";")[0] ?? ""}).`);
  }
  if (!cut && text.length <= limits.maxCharacters) {
    return { url: at.href, text };
  }
  const kept = text.slice(0, limits.maxCharacters);
  const note = `[Dipper cut the page here, at ${String(kept.length)} characters.]`;
  return { url: at.href, text: `${kept}\n\n${note}` };
}

/**
 * Where a redirect leads. One to another site stops the read: the person allowed this host only,
 * and a site that redirects could pass on what the address held (concept/agent-runtime.md).
 */
function redirected(at: URL, response: IncomingMessage): URL {
  const next = URL.parse(response.headers.location ?? "", at.href);
  response.resume();
  if (next === null || (next.protocol !== "https:" && next.protocol !== "http:")) {
    return fail(`${at.href} redirects to an address Dipper can't read.`);
  }
  if (next.host !== at.host) {
    return fail(`${at.href} redirects to another site, ${next.href}. Read that address instead.`);
  }
  return next;
}

async function follow(
  start: URL,
  agents: Agents,
  limits: WebLimits,
  signal: AbortSignal,
): Promise<WebPage> {
  let at = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const { response, status } = await send(at, agents, signal);
    if (response.headers[PROXY_ERROR] !== undefined) {
      response.resume();
      throw proxyAnswer(at.href, status);
    }
    if (REDIRECTS.has(status)) {
      at = redirected(at, response);
    } else if (status >= 200 && status < 300) {
      return pageOf(at, response, limits);
    } else {
      response.resume();
      return fail(`${at.href} answered with status ${String(status)}.`);
    }
  }
  return fail(`${start.href} redirected more than ${String(MAX_REDIRECTS)} times.`);
}

/**
 * Why a read failed below HTTP: the proxy is down, it answered an https address itself, which
 * Node reports as a failed tunnel, or the connection dropped.
 */
function failure(url: string, error: unknown): CommandError {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  if (code === "ERR_PROXY_TUNNEL" && error instanceof Error && "statusCode" in error) {
    return proxyAnswer(url, error.statusCode, error);
  }
  if (code === "ECONNREFUSED") {
    const message = "Dipper's outbound proxy isn't running, so it can't read web pages.";
    return new CommandError("upstream", message, { cause: error });
  }
  return new CommandError("upstream", `Dipper couldn't read ${url}.`, { cause: error });
}

/** Reads pages through the outbound proxy at `proxyUrl`, and no other way. */
export function proxyWebReader(proxyUrl: string, limits: Partial<WebLimits> = {}): WebReader {
  const all = { ...LIMITS, ...limits };
  const proxyEnv = { HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl };
  const agents = { http: new HttpAgent({ proxyEnv }), https: new HttpsAgent({ proxyEnv }) };
  return {
    read: async (url, signal) => {
      const start = URL.parse(url);
      if (start === null || (start.protocol !== "https:" && start.protocol !== "http:")) {
        return fail(`${url} isn't an http or https address.`);
      }
      // A name and password in the address would go out as a sign-in.
      start.username = "";
      start.password = "";
      const timeout = AbortSignal.timeout(all.timeoutMs);
      const stop = signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
      try {
        return await follow(start, agents, all, stop);
      } catch (error) {
        if (error instanceof CommandError || signal?.aborted === true) {
          throw error;
        }
        if (timeout.aborted) {
          return fail(`${start.href} took too long to answer.`, error);
        }
        throw failure(start.href, error);
      }
    },
  };
}
