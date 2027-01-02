// `dipper mcp` for a Dipper on another machine: carries MCP messages between an agent on this
// computer, over stdio, and the server's /mcp, over Streamable HTTP, with the CLI's own sign-in
// (concept/external-mcp.md#local-mcp). The server decides which tools and profile the sign-in has.
// Stdout carries only JSON-RPC, one message a line.
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { isRecord, parsedJson } from "@dipper/core";
import { messageOf } from "../io.ts";
import { piecesOf, send, textOf, type HttpReply } from "./http.ts";
import { headersFor, type Server } from "./server.ts";

type Fields = Readonly<Record<string, unknown>>;

const fieldsAt = (value: Fields, key: string): Fields => {
  const found = value[key];
  return isRecord(found) ? found : {};
};

const textAt = (value: Fields, key: string): string | undefined => {
  const found = value[key];
  return typeof found === "string" ? found : undefined;
};

/** The JSON on a line, or undefined for a line that isn't an MCP message. */
function messageIn(line: string): Fields | undefined {
  const value = parsedJson(line);
  return isRecord(value) ? value : undefined;
}

/** Header values hold visible ASCII. The MCP spec sends any other text as base64 in a marker. */
function headerText(value: string): string {
  return /^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(value) && !value.startsWith("=?base64?")
    ? value
    : `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

const VERSION_KEY = "io.modelcontextprotocol/protocolVersion";

/** The headers that repeat what the message says, which newer MCP revisions require. */
function mcpHeaders(message: Fields, negotiated: string | undefined): Record<string, string> {
  const params = fieldsAt(message, "params");
  const version = textAt(fieldsAt(params, "_meta"), VERSION_KEY) ?? negotiated;
  const method = textAt(message, "method");
  const name = textAt(params, "name") ?? textAt(params, "uri") ?? textAt(params, "taskId");
  return {
    ...(version === undefined ? {} : { "mcp-protocol-version": version }),
    ...(method === undefined ? {} : { "mcp-method": method }),
    ...(name === undefined ? {} : { "mcp-name": headerText(name) }),
  };
}

/** The messages in a reply, which is one message as JSON or several as server-sent events. */
async function* messagesIn(url: URL, reply: HttpReply): AsyncGenerator<string> {
  if (!reply.type.startsWith("text/event-stream")) {
    yield await textOf(url, reply);
    return;
  }
  const decoder = new TextDecoder();
  let rest = "";
  let data: string[] = [];
  for await (const piece of piecesOf(url, reply)) {
    const lines = (rest + decoder.decode(piece, { stream: true })).split(/\r?\n/);
    rest = lines.pop() ?? "";
    for (const line of lines) {
      if (line === "") {
        yield data.join("\n");
        data = [];
      } else if (line.startsWith("data:")) {
        data.push(line.slice(5).replace(/^ /, ""));
      }
    }
  }
  yield data.join("\n");
}

/** The ID of a message that waits for an answer, or undefined for a notification or an answer. */
const requestId = ({ id, method }: Fields): unknown => (method === undefined ? undefined : id);

interface Bridge {
  readonly server: Server;
  readonly input: Readable;
  readonly output: Writable;
  readonly say: (text: string) => void;
}

/** One connection's state: the protocol version agreed, and the requests under way. */
class Connection {
  private negotiated: string | undefined;
  private readonly underWay = new Map<unknown, AbortController>();
  private readonly bridge: Bridge;

  constructor(bridge: Bridge) {
    this.bridge = bridge;
  }

  /** Sends one message on, and writes back whatever the server answers. */
  async carry(message: Fields): Promise<void> {
    const { method } = message;
    const id = requestId(message);
    if (method === "notifications/cancelled") {
      // The server keeps no session, so ending the request is what cancels it.
      this.underWay.get(fieldsAt(message, "params")["requestId"])?.abort();
      return;
    }
    const stop = new AbortController();
    if (id !== undefined) {
      this.underWay.set(id, stop);
    }
    try {
      await this.exchange(message, stop.signal);
    } catch (error) {
      if (!stop.signal.aborted) {
        this.fail(id, messageOf(error));
      }
    } finally {
      this.underWay.delete(id);
    }
  }

  stop(): void {
    for (const request of this.underWay.values()) {
      request.abort();
    }
  }

  private async exchange(message: Fields, signal: AbortSignal): Promise<void> {
    const { server } = this.bridge;
    const url = new URL("/mcp", server.url);
    const headers = {
      ...headersFor(server),
      ...mcpHeaders(message, this.negotiated),
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    const reply = await send(url, {
      method: "POST",
      headers,
      body: JSON.stringify(message),
      signal,
    });
    if (reply.status === 401) {
      reply.body.resume();
      throw new Error(server.signInHint);
    }
    const id = requestId(message);
    let answered = false;
    for await (const text of messagesIn(url, reply)) {
      answered = this.write(text, id) || answered;
    }
    if (!answered && (id !== undefined || reply.status >= 400)) {
      throw new Error(`${url.origin} answered ${String(reply.status)} without an MCP reply.`);
    }
  }

  /** Writes a message on its own line, and says whether it answers the request with this ID, if any. */
  private write(text: string, id: unknown): boolean {
    const message = messageIn(text);
    if (message === undefined) {
      return false;
    }
    this.negotiated ??= textAt(fieldsAt(message, "result"), "protocolVersion");
    // A server that fails before it reads a request answers with a null ID, which the agent can't
    // match to what it sent.
    const sent = id !== undefined && message["id"] === null ? { ...message, id } : message;
    this.bridge.output.write(`${JSON.stringify(sent)}\n`);
    return id === undefined || sent["id"] === id;
  }

  /** Answers a request that got no reply, so the agent doesn't wait for one. */
  private fail(id: unknown, reason: string): void {
    this.bridge.say(reason);
    if (id !== undefined) {
      const error = { code: -32000, message: reason };
      this.bridge.output.write(`${JSON.stringify({ jsonrpc: "2.0", id, error })}\n`);
    }
  }
}

/** Serves until the agent closes stdin, then lets the requests under way finish. */
export async function bridgeMcp(bridge: Bridge): Promise<void> {
  const connection = new Connection(bridge);
  // An agent that went away takes its requests with it.
  bridge.output.once("error", () => {
    connection.stop();
  });
  const carrying = new Set<Promise<void>>();
  // Everything after the handshake waits for it, since it settles the protocol version.
  let handshake = Promise.resolve();
  for await (const line of createInterface({ input: bridge.input, crlfDelay: Infinity })) {
    if (line.trim() === "") {
      continue;
    }
    const message = messageIn(line);
    if (message === undefined) {
      bridge.say("ignored a line on stdin that isn't an MCP message.");
      continue;
    }
    if (message["method"] === "initialize") {
      handshake = connection.carry(message);
    }
    await handshake;
    if (message["method"] !== "initialize") {
      const carried = connection.carry(message).finally(() => carrying.delete(carried));
      carrying.add(carried);
    }
  }
  await Promise.all(carrying);
}
