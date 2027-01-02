// What only the web server can do for a command: reach people's chats, run a routine, write a summary, compile a custom
// app, send an invite, make a scheduled pass, and end someone's sign-ins. Every call this server answers gets the same
// ones, whether it came from the web app, the CLI over HTTP, the chat, or /mcp, so a command never
// works on one of them alone (concept/commands.md). A new service is one more line here.
import {
  openConnections,
  proxyWebReader,
  storeMigration,
  type Config,
  type ContextOptions,
  type McpServers,
  type Stores,
} from "@dipper/core";
import type { AgentPorts } from "./agent-ports.ts";
import { codeToolsFor } from "./code-tools.ts";
import { createFontLoader, type FontLoader } from "./custom-fonts.ts";
import { reportAuditLoss } from "./grant-audit.ts";
import { heldAnswers } from "./held-answers.ts";
import type { SignIn } from "./sign-in.ts";
import { errorName, log } from "./telemetry/log.ts";
import { reportStores } from "./usage.ts";

/** The parts of a running server the services come from. */
export interface ServiceParts {
  readonly stores: Stores;
  /** The MCP servers, which hold the sign-ins in progress. */
  readonly mcp: McpServers;
  /** Unset where nobody signs in. */
  readonly signIn?: Pick<SignIn, "tokens" | "accounts" | "invites"> | undefined;
  /** What the in-app agent offers, read on each call: it opens with these services itself. */
  readonly agent: AgentPorts;
  /** Dipper's scheduled passes, the ones this server's timers make. */
  readonly schedule?: ContextOptions["schedule"];
  /** Draws pages for view.screenshot. Unset, a headless browser does. */
  readonly capture?: ContextOptions["capture"];
  /** Shared server-side font loader for custom apps, components, and slides. */
  readonly fonts?: FontLoader | undefined;
}

/** What contextFor takes for one call in this server. */
export type Services = () => Promise<ContextOptions>;

/** A draft file the draft list skipped. The log says only what kind of error, never the data. */
function reportDraft(error: unknown): void {
  log("warn", "draft_unreadable", { error: errorName(error) });
}

/** The services of this server, for the web app, the CLI, the chat, and /mcp alike. */
export function servicesFor(
  config: Pick<Config, "outboundProxyUrl" | "auth" | "databaseUrl" | "publicUrl" | "webUrl"> &
    Partial<Pick<Config, "repoDir" | "dataDir">>,
  { stores, mcp, signIn, agent, schedule, capture, fonts }: ServiceParts,
): Services {
  // Pages reach the agent only through the stack's outbound proxy. Without one, web.read says
  // it can't read pages (concept/agent-runtime.md#untrusted-content).
  const { outboundProxyUrl } = config;
  const web = outboundProxyUrl === undefined ? undefined : proxyWebReader(outboundProxyUrl);
  const connections = openConnections(config, stores.keychain);
  const migrateStores = storeMigration(config, reportStores);
  const code = codeToolsFor(fonts ?? createFontLoader({ outboundProxyUrl }));
  return async () => ({
    ...(await agent()),
    served: true,
    // A server with no database has only temporary stores. A service with its own sign-in
    // provider can also supply the stores directly, including a hosted test server.
    readOnlyHome: config.databaseUrl === undefined && signIn === undefined,
    report: reportDraft,
    reportAuditLoss,
    stores,
    heldAnswers,
    feedback: stores.feedback,
    mcp,
    connections,
    web,
    capture,
    code,
    tokens: signIn?.tokens,
    accounts: signIn?.accounts,
    invites: signIn?.invites,
    schedule,
    migrateStores,
  });
}
