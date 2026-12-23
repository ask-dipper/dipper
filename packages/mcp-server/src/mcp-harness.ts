// The MCP endpoint for tests: served over real HTTP on a free port, and called with JSON-RPC.
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Config, Context, Stores } from "@dipper/core";
import { mcpHandler } from "./handler.ts";

/** Stands in for the view's HTML, which the UI package builds. */
const VIEW_HTML = "<!doctype html><title>Dipper</title>";

const servers: Server[] = [];

/** Stops every server `listen` started. */
export function closeServers(): void {
  for (const server of servers.splice(0)) {
    server.close();
  }
}

/** What an endpoint is served with besides its config, as mcpHandler takes them. */
interface ListenOptions {
  /** Sent on the 401 a request made as nobody gets. */
  readonly challenge?: string;
  /** Where each tool's command call is recorded as a usage event. */
  readonly stores?: Stores;
  /** Hears the server's errors. */
  readonly logError?: (error: Error) => void;
  /** Reads who a request is made as, in place of ?as=. */
  readonly personOf?: Parameters<typeof mcpHandler>[1];
  /** Replaces headless Chromium for view.screenshot in tests. */
  readonly capture?: Context["capture"] | undefined;
}

/** Serves the endpoint with this config on a free port, and returns the port. */
export async function listen(
  config: Config,
  { challenge, stores, logError, personOf, capture }: ListenOptions = {},
): Promise<number> {
  const handle = mcpHandler(
    config,
    // ?as= names the person, who may write unless ?scope=read says they only read.
    personOf ??
      (async (request) => {
        const query = new URL(request.url, "http://127.0.0.1").searchParams;
        const as = query.get("as");
        const scope = query.get("scope") === "read" ? "read" : "write";
        // An app signed them in, unless ?via=token says they send a personal token.
        const via = query.get("via") === "token" ? "token" : "app";
        const profile = query.get("profile") === "developer" ? "developer" : undefined;
        return Promise.resolve(
          as === null
            ? undefined
            : { email: as, scope, via, ...(profile === undefined ? {} : { profile }) },
        );
      }),
    async () => Promise.resolve(VIEW_HTML),
    { challenge, stores, logError, capture },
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
  /** The WWW-Authenticate header, if any. */
  readonly challenge?: string;
  /** The Cache-Control header. */
  readonly cacheControl: string | undefined;
}

interface Target {
  readonly port: number;
  /** The Host header's name. */
  readonly host?: string;
  /** The Origin header a browser sends. */
  readonly origin?: string;
}

/**
 * Sends one JSON-RPC request to the endpoint, and reads the reply as JSON or as an event. An
 * empty reply has no body.
 */
export async function call(
  target: Target,
  path: string,
  method: string,
  params: object,
): Promise<Reply> {
  const { host = "127.0.0.1", port, origin } = target;
  const headers = {
    host: `${host}:${String(port)}`,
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
        const challenge = res.headers["www-authenticate"];
        resolve({
          status: res.statusCode ?? 0,
          body,
          cacheControl: res.headers["cache-control"],
          ...(challenge === undefined ? {} : { challenge }),
        });
      });
    });
    req.on("error", reject);
    req.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
  });
}
