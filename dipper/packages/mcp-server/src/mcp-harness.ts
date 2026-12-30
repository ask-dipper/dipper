// The MCP endpoint for tests: served over real HTTP on a free port, and called with JSON-RPC.
import { mkdtemp } from "node:fs/promises";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  contextFor,
  memoryStores,
  runCommand,
  type Config,
  type Context,
  type ContextOptions,
} from "@dipper/core";
import { mcpHandler } from "./handler.ts";

/** Stands in for the view's HTML, which the UI package builds. */
const VIEW_HTML = "<!doctype html><title>Dipper</title>";

const servers: Server[] = [];

/** What the endpoints logged, for a test to read. */
export const loggedErrors: Error[] = [];

/** Stops every server `listen` started. */
export function closeServers(): void {
  for (const server of servers.splice(0)) {
    server.close();
  }
}

/** A new folder for an endpoint's drafts. */
export async function dataDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "dipper-mcp-data-"));
}

/** Has an admin publish an event with this text that every conversation includes. */
export async function pinEvent(
  config: Config,
  stores: ContextOptions["stores"],
  text: string,
): Promise<void> {
  const maya = await contextFor(
    config,
    "maya@acme.com",
    { name: "web", via: "session" },
    { stores },
  );
  const event = {
    ...{ id: "tents", type: "launch", title: "Tents", text, activation: "always" },
    dates: { start: "2026-11-10" },
  };
  const reply = await runCommand("event.publish", event, maya);
  if (!reply.ok) {
    throw new Error(reply.error.message);
  }
}

/**
 * Serves the endpoint with this config on a free port, and returns the port. `capture` replaces
 * headless Chromium for view.screenshot, and `sandbox` runs scripts.
 */
export async function listen(
  config: Config,
  capture?: Context["capture"],
  sandbox?: Context["sandbox"],
  stores: ContextOptions["stores"] = memoryStores(() => undefined, { testAudit: true }),
): Promise<number> {
  const handle = mcpHandler(
    config,
    // ?as= names the person, who may write unless ?scope=read says they only read.
    async (request) => {
      const query = new URL(request.url, "http://127.0.0.1").searchParams;
      const as = query.get("as");
      const scope = query.get("scope") === "read" ? "read" : "write";
      // An app signed them in, unless ?via=token says they send a personal token.
      const via = query.get("via") === "token" ? "token" : "app";
      // Sign-in names no profile for an analyst, so the server's default has to hold.
      const profile = query.get("profile") === "developer" ? "developer" : undefined;
      return Promise.resolve(
        as === null
          ? undefined
          : { email: as, scope, via, ...(profile === undefined ? {} : { profile }) },
      );
    },
    async () => Promise.resolve(VIEW_HTML),
    {
      services: async () => Promise.resolve({ capture, sandbox, stores }),
      logError: (error) => loggedErrors.push(error),
    },
  );
  const server = createServer((request, response) => {
    // Express always sets these. Plain Node leaves them optional.
    const { method = "GET", url = "/" } = request;
    void handle(Object.assign(request, { method, url }), response);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address: AddressInfo | string | null = server.address();
  return typeof address === "object" && address !== null ? address.port : 0;
}

interface Reply {
  readonly status: number;
  readonly body: unknown;
  /** The Cache-Control header. */
  readonly cacheControl: string | undefined;
}

/**
 * Sends one JSON-RPC request to the endpoint, and reads the reply as JSON or as an event. An
 * empty reply has no body.
 */
export async function call(
  port: number,
  path: string,
  method: string,
  params: object,
  /** The Origin header a browser sends. */
  origin?: string,
): Promise<Reply> {
  const headers = {
    host: `127.0.0.1:${String(port)}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...(origin === undefined ? {} : { origin }),
  };
  return new Promise<Reply>((resolve, reject) => {
    const options = { host: "127.0.0.1", port, path, method: "POST", headers };
    const req = httpRequest(options, (res) => {
      let text = "";
      res.on("data", (chunk: Buffer) => (text += chunk.toString()));
      res.on("end", () => {
        const json = /^data: (.*)$/m.exec(text)?.[1] ?? text;
        const body: unknown = json === "" ? undefined : JSON.parse(json);
        const cacheControl = res.headers["cache-control"];
        resolve({ status: res.statusCode ?? 0, body, cacheControl });
      });
    });
    req.on("error", reject);
    req.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
  });
}

/** Opens a connection as an MCP host does, and returns the reply, which has the instructions. */
export async function initialize(port: number, path: string): Promise<Reply> {
  return call(port, path, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "test", version: "1.0.0" },
  });
}
