// Dipper's web server. It listens on 127.0.0.1 only, until a stack is hosted.
import { createServer, type Server } from "node:http";
import {
  openMcpServers,
  pickerIsOn,
  serverAddresses,
  signRenderToken,
  type Capture,
  type Config,
  type McpServers,
  type Stores,
} from "@dipper/core";
import { mcpHandler } from "@dipper/mcp-server";
import type { Agent } from "@dipper/agent";
import express, { type Request } from "express";
import { supportRoutes } from "./support.ts";
import { portsOf } from "./agent-ports.ts";
import { chatAgentOptions } from "./chat-agent.ts";
import { chatRoutes } from "./chat.ts";
import { mcpIconRoutes } from "./mcp-icon.ts";
import { mcpClientRoutes } from "./mcp-client.ts";
import { mountClient } from "./client.ts";
import { codeTools } from "./code-tools.ts";
import { reportDraft } from "./command-context.ts";
import { commandRoutes } from "./commands.ts";
import { answerError, keepMcpReply, reportMcpError } from "./errors.ts";
import { webPort } from "./free-port.ts";
import { identify, identifyMcp, personRoutes } from "./person.ts";
import type { ReadPool } from "./read-pool.ts";
import { requestBoundary } from "./request-boundary.ts";
import type { SignIn } from "./sign-in.ts";
import { memoryOnly } from "./usage.ts";
import { log } from "./telemetry/log.ts";
import { requestId } from "./telemetry/request-id.ts";
import { healthRoutes } from "./telemetry/routes.ts";
import { viewHtml } from "./view.ts";

/**
 * Room for a message's four images, each up to 2 MB as base64, and its two CSV files, each up to
 * 2 MB, a third longer as base64, beside its text.
 */
const MESSAGE_LIMIT = "14mb";

export interface ServerOptions {
  /** Serve the browser app through Vite instead of the built files. */
  readonly dev: boolean;
  /** Sign-in, which main.ts starts from the config. Without it, only the picker says who views. */
  readonly signIn?: SignIn | undefined;
  /**
   * Where usage events and pins are kept, which main.ts opens in the stack's Postgres. Without
   * it, they are kept in memory while the server runs.
   */
  readonly stores?: Stores;
  /** The MCP servers the chat uses, which main.ts opens. Without them, the server opens its own. */
  readonly mcp?: McpServers;
  /** The in-app agent, which main.ts opens. Without it, or a model chosen for it, chat is off. */
  readonly agent?: Agent | undefined;
  /** The worker threads that answer reads, which main.ts starts. Without them, none does. */
  readonly readers?: ReadPool | undefined;
  /** Closes chat event streams when the process stops. */
  readonly shutdown?: AbortSignal | undefined;
  /** What draws an answer's PNG. Left out, a headless browser. */
  readonly capture?: (capture: Capture) => Promise<Buffer>;
}

/** Warns once at startup when code runs have no kernel sandbox runtime (concept/sandbox.md). */
function warnIfUnsandboxed(sandbox: Config["sandbox"]): void {
  if (sandbox !== undefined && sandbox.runtime === undefined) {
    log("warn", "sandbox_without_runtime", { image: sandbox.image });
  }
}

/** Ensures the listen URL and sign-in boundary satisfy startup requirements. */
function verifiedWebUrl(config: Config, signIn: SignIn | undefined, picker: boolean): string {
  if (config.webUrl === undefined) {
    throw new Error("Set DIPPER_WEB_URL to the address the web server listens on.");
  }
  if (signIn === undefined && !picker) {
    throw new Error(
      "A web server at an address other than this machine needs sign-in. Set DIPPER_AUTH_SECRET.",
    );
  }
  return config.webUrl;
}

/** How answer PNG rendering authenticates: render tokens when auth is set, else local picker. */
function answerRendering(config: Config, picker: boolean) {
  const secret = config.auth?.secret;
  const renderToken =
    secret === undefined
      ? undefined
      : (email: string, conversation: string, callId: string) =>
          signRenderToken(secret, { email, scope: { kind: "answer", conversation, callId } });
  return {
    pagesUrl: picker || secret !== undefined ? config.webUrl : undefined,
    renderToken,
  };
}

/** Common response headers, including on errors before the routes run. */
function webApp() {
  const app = express();
  app.disable("x-powered-by");
  // First, so every request has an ID, and uptime checks pass every boundary below.
  app.use(requestId, healthRoutes());
  // No other site may show a page in a frame, where a hidden click could allow an app.
  app.use((_request, response, next) => {
    response.setHeader("x-content-type-options", "nosniff");
    // A page address can hold an invitation, a sign-in link, or dashboard filters.
    response.setHeader("referrer-policy", "no-referrer");
    response.setHeader("x-frame-options", "DENY");
    // A custom app or component runs in a frame, which could otherwise open an outside address
    // with the data in it. Pages with a policy of their own repeat frame-src.
    response.setHeader("content-security-policy", "frame-ancestors 'none'; frame-src 'self'");
    next();
  });
  // A browser may change accounts between visits. Only static assets can be reused that way.
  app.use(["/api", "/mcp"], (_request, response, next) => {
    response.setHeader("cache-control", "no-store");
    next();
  });
  return app;
}

function mountMcp(
  app: express.Express,
  config: Config,
  signIn: SignIn | undefined,
  {
    stores,
    capture,
    agent,
    mcp,
  }: {
    readonly stores: Stores;
    readonly capture: ServerOptions["capture"];
    readonly agent: ServerOptions["agent"];
    readonly mcp: McpServers;
  },
): void {
  app.all(
    "/mcp{/*rest}",
    express.json({ limit: "2mb" }),
    keepMcpReply,
    mcpHandler<Request>(config, identifyMcp(config, signIn), viewHtml(), {
      stores,
      report: reportDraft,
      logError: reportMcpError,
      challenge: signIn?.mcpChallenge,
      capture,
      aiCatalog: agent?.aiCatalog,
      code: codeTools,
      mcp,
      tokens: signIn?.tokens,
    }),
  );
}

/** Starts the server on the port in config.webUrl. */
export async function startServer(config: Config, options: ServerOptions): Promise<Server> {
  const { agent, signIn, stores = memoryOnly() } = options;
  const { mcp = openMcpServers(config, stores.mcpVault) } = options;
  const picker = pickerIsOn(config);
  const webUrl = verifiedWebUrl(config, signIn, picker);
  warnIfUnsandboxed(config.sandbox);
  const app = webApp();
  // MCP checks its own host, origin, and tokens, outside the browser boundary.
  mountMcp(app, config, signIn, { stores, mcp, agent, capture: options.capture });
  app.use(requestBoundary(serverAddresses(config)));
  requestBodies(app, signIn);
  app.use(personRoutes(config, signIn));
  app.use(mcpClientRoutes(config));
  const whoIs = identify(config, signIn);
  const answers = {
    whoIs,
    feedback: stores.feedback,
    ...answerRendering(config, picker),
    capture: options.capture,
  };
  const ports = portsOf(agent);
  app.use(mcpIconRoutes(config, { mcp, whoIs, signsIn: signIn !== undefined }));
  app.use(
    supportRoutes({
      ...answers,
      contextOf: chatAgentOptions(config, stores, { tokens: signIn?.tokens, mcp }).contextOf,
      agent: ports,
    }),
  );
  app.use(
    commandRoutes(config, whoIs, {
      signIn,
      stores,
      mcp,
      agent: ports,
      code: codeTools,
      readers: options.readers,
    }),
  );
  app.use(
    chatRoutes({
      agent,
      ...answers,
      signsIn: signIn !== undefined,
      shutdown: options.shutdown,
    }),
  );
  const server = createServer(app);
  await mountClient(app, options.dev ? server : undefined);
  app.use(answerError);
  return listen(server, webPort(new URL(webUrl)));
}

function requestBodies(app: express.Express, signIn: SignIn | undefined): void {
  // Before the JSON parser, since Better Auth reads the body itself. Better Auth also answers the
  // metadata that tells MCP clients where to sign in, which they look for at the root.
  if (signIn !== undefined) {
    // Older versions let browsers cache chat images for a year.
    app.post("/api/auth/sign-out", (_request, response, next) => {
      response.setHeader("clear-site-data", '"cache"');
      next();
    });
    // The Node adapter accepts a string body. Bound it even without Content-Length, leaving
    // JSON and OAuth forms for Better Auth to interpret with their original content type.
    const authBody = express.text({ limit: "1mb", type: () => true, inflate: false });
    app.all("/api/auth/{*rest}", authBody, signIn.handler);
    app.get("/.well-known/{*rest}", signIn.handler);
  }
  // An Ask message, a local chart table or CSV upload may be larger than a normal command.
  app.post("/api/chat/conversations/:id/messages", express.json({ limit: MESSAGE_LIMIT }));
  app.post(
    ["/api/support/__files", "/api/support/__png", "/api/support/answer.chart"],
    express.json({ limit: MESSAGE_LIMIT }),
  );
  app.use(express.json({ limit: "1mb" }));
}

async function listen(server: Server, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const failed = (error: Error) => {
      server.close();
      reject(error);
    };
    server.once("error", failed);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", failed);
      resolve(server);
    });
  });
}
