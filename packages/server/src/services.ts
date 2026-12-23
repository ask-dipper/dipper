// What only the web server can do for a command: run a routine, write a summary, compile a custom
// app, send an invite, and end someone's sign-ins. Every call this server answers gets the same
// ones, whether it came from the web app, the CLI over HTTP, the chat, or /mcp, so a command never
// works on one of them alone (concept/commands.md). A new service is one more line here.
import type { Agent } from "@dipper/agent";
import { proxyWebReader, type Config, type ContextOptions, type Stores } from "@dipper/core";
import { createCustomBundler } from "./custom-bundler.ts";
import type { SignIn } from "./sign-in.ts";
import { errorName, log } from "./telemetry/log.ts";

/** The parts of a running server the services come from. */
export interface ServiceParts {
  readonly stores: Stores;
  /** Unset where nobody signs in. */
  readonly signIn?: Pick<SignIn, "tokens" | "invites"> | undefined;
  /**
   * The in-app agent, read on each call, since it opens with these services itself. Undefined
   * where no AI model is named.
   */
  readonly agent: () => Partial<Pick<Agent, "routineRunner" | "summaryWriter">> | undefined;
  /** Draws pages for view.screenshot. Unset, a headless browser does. */
  readonly capture?: ContextOptions["capture"];
}

/** What contextFor takes for one call in this server. */
export type Services = () => ContextOptions & { readonly stores: Stores };

/** A draft file the draft list skipped. The log says only what kind of error, never the data. */
function reportDraft(error: unknown): void {
  log("warn", "draft_unreadable", { error: errorName(error) });
}

/** The services of this server, for the web app, the CLI, the chat, and /mcp alike. */
export function servicesFor(
  { outboundProxyUrl }: Pick<Config, "outboundProxyUrl">,
  { stores, signIn, agent, capture }: ServiceParts,
): Services {
  const bundleCustomApp = createCustomBundler();
  // Pages reach the agent only through the stack's outbound proxy. Without one, web.read says
  // it can't read pages (concept/agent-runtime.md#untrusted-content).
  const web = outboundProxyUrl === undefined ? undefined : proxyWebReader(outboundProxyUrl);
  return () => {
    const running = agent();
    return {
      served: true,
      report: reportDraft,
      stores,
      web,
      capture,
      tokens: signIn?.tokens,
      invites: signIn?.invites,
      routineRunner: running?.routineRunner,
      summaryWriter: running?.summaryWriter,
      bundleCustomApp,
    };
  };
}
