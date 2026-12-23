// The /mcp endpoint: Streamable HTTP with no sessions. The web server says who each request acts
// as: the person an app signed in as, or on this machine ?as= on the URL. It serves this machine,
// the web server's address in DIPPER_WEB_URL, and the public address in DIPPER_PUBLIC_URL that
// `pnpm tunnel` serves (concept/external-mcp.md).
import type { IncomingMessage, ServerResponse } from "node:http";
import { serverAddresses, type Config, type Context, type Stores } from "@dipper/core";
import {
  hostHeaderValidation,
  localhostOriginValidation,
  toNodeHandler,
} from "@modelcontextprotocol/node";
import { createMcpHandler, localhostAllowedHostnames } from "@modelcontextprotocol/server";
import { serverForRequest } from "./server.ts";
import type { McpPerson } from "./tools.ts";

/** A request as a framework such as Express hands it over, with its JSON body parsed. */
type McpRequest = IncomingMessage & {
  readonly method: string;
  readonly url: string;
  readonly body?: unknown;
};

/** What mcpHandler takes besides who asks and the view, each described on it. */
interface McpHandlerOptions {
  readonly challenge?: string | undefined;
  readonly stores?: Stores | undefined;
  readonly report?: (error: unknown) => void;
  readonly logError?: ((error: Error) => void) | undefined;
  readonly capture?: Context["capture"] | undefined;
  readonly aiCatalog?: Context["aiCatalog"] | undefined;
  readonly code?: Pick<Context, "bundleCustomApp" | "checkCode"> | undefined;
  readonly mcp?: Context["mcp"];
  readonly tokens?: Context["tokens"];
}

/**
 * Builds the /mcp handler.
 *
 * - `personOf` reads who the request is made as, and whether they may write.
 * - `viewHtml` reads the HTML of the view MCP hosts draw tool results in.
 * - `challenge`, when set, goes out as WWW-Authenticate on the 401 a request made as nobody gets,
 *   which tells the app how to sign in.
 * - `stores`, when set, records each tool's command call as a usage event.
 * - `aiCatalog`, when set, says which AI models Dipper knows.
 * - `mcp` and `tokens`, when set, let a command that takes someone out of access.yaml also delete
 *   their sign-ins to MCP servers and their API tokens.
 * - `report` hears about draft files the draft list skipped.
 * - `logError` hears about the server's own failures, such as an access.yaml it can't read, which
 *   the host sees only as an internal error, and about requests the MCP SDK rejected.
 *
 * It answers only at /mcp: any other path under it gets a bare 404. It refuses a request whose
 * Host isn't this machine or one of the server's addresses (serverAddresses), or whose Origin isn't
 * this machine, so a web page can't reach the tools through the browser (DNS rebinding).
 */
export function mcpHandler<R extends McpRequest>(
  config: Config,
  personOf: (request: R) => Promise<McpPerson | undefined>,
  viewHtml: () => Promise<string>,
  { challenge, logError, ...kept }: McpHandlerOptions = {},
): (request: R, response: ServerResponse) => Promise<void> {
  const ownHosts = serverAddresses(config).map((url) => new URL(url).hostname);
  const hostIsAllowed = hostHeaderValidation([...localhostAllowedHostnames(), ...ownHosts]);
  const originIsLocal = localhostOriginValidation();
  const handlerOptions = logError === undefined ? {} : { onerror: logError };
  return async (request, response) => {
    if (request.url.split("?")[0] !== "/mcp") {
      response.writeHead(404).end();
      return;
    }
    if (!hostIsAllowed(request, response) || !originIsLocal(request, response)) {
      return;
    }
    const caller = await callerOf(personOf, request, response, logError);
    if (caller === undefined) {
      return;
    }
    const { person } = caller;
    if (person === undefined && challenge !== undefined) {
      response
        .writeHead(401, { "content-type": "application/json", "www-authenticate": challenge })
        .end(JSON.stringify(SIGN_IN_FIRST));
      return;
    }
    const profile = person?.profile ?? "analyst";
    const setup = { ...kept, config, person, profile, viewHtml };
    const handler = createMcpHandler(serverForRequest(setup), handlerOptions);
    try {
      await privateReplies(handler)(request, response, request.body);
    } finally {
      await handler.close();
    }
  };
}

/**
 * The SDK sets its own stream headers after Express. Keep its no-transform directive and
 * prevent caches from retaining a person's tool results.
 */
function privateReplies(handler: Parameters<typeof toNodeHandler>[0]) {
  return toNodeHandler({
    fetch: async (input, options) => {
      const reply = await handler.fetch(input, options);
      reply.headers.set("cache-control", "no-store, no-transform");
      return reply;
    },
  });
}

/**
 * Who the request is made as, or undefined once it has answered that the server couldn't tell,
 * such as when it can't read access.yaml or reach the database tokens live in. That failure is the
 * server's, so it goes to logError and the host gets a JSON-RPC error with no detail, as for any
 * other failure of the endpoint, not a crash page.
 */
async function callerOf<R>(
  personOf: (request: R) => Promise<McpPerson | undefined>,
  request: R,
  response: ServerResponse,
  logError: ((error: Error) => void) | undefined,
): Promise<{ readonly person: McpPerson | undefined } | undefined> {
  try {
    return { person: await personOf(request) };
  } catch (error) {
    logError?.(
      error instanceof Error
        ? error
        : new Error("Identifying the caller failed.", { cause: error }),
    );
    response
      .writeHead(500, { "content-type": "application/json" })
      .end(JSON.stringify(COULD_NOT_IDENTIFY));
    return undefined;
  }
}

/** The JSON-RPC error a request gets when the server fails to tell who made it. */
const COULD_NOT_IDENTIFY = {
  jsonrpc: "2.0",
  id: null,
  error: { code: -32603, message: "Dipper couldn't check who is calling. Try again." },
};

/** The JSON-RPC error a request made as nobody gets, beside the 401. */
const SIGN_IN_FIRST = {
  jsonrpc: "2.0",
  id: null,
  error: { code: -32001, message: "Sign in to Dipper first." },
};
