// What the web server opens the chat's agent with (concept/chat.md): each person's command context
// as commands on the web get it, with the app drafts and the stores, on the chat surface; the usage
// ledger each run's AI model use is written to; and AI usage alerts and failures in the agent's
// background work, in the server's log (concept/models-and-usage.md#caps).
import type { AgentOptions, UsageAlert } from "@dipper/agent";
import {
  contextFor,
  proxyWebReader,
  storeMigration,
  type Config,
  type Context,
  type Schedule,
  type Stores,
  type TokenStore,
} from "@dipper/core";
import { reportDraft } from "./commands.ts";
import { log, reportError } from "./telemetry/log.ts";

/** Logs that the month's AI model spend crossed a line, with its numbers and nobody's data. */
function logAlert(alert: UsageAlert): void {
  log("warn", "ai_usage_alert", {
    alert: alert.alert,
    month: alert.month,
    spent_usd: alert.spentUsd,
    fair_use_usd: alert.fairUseUsd,
    ceiling_usd: alert.ceilingUsd,
  });
}

/**
 * Logs a failure in the agent's background work, such as a run that couldn't be recorded, by its
 * class, and reports it (reportError). Thrown instead, it would end the server for everyone.
 */
function logFailure(error: unknown): void {
  reportError("agent_background_failed", error);
}

type ChatAgentOptions = Required<
  Pick<AgentOptions, "contextOf" | "feedback" | "ledger" | "onAlert" | "onError" | "routines">
>;

/**
 * The agent's options for this server: the person's context with its web reader, the ledger, the review list its gaps
 * go to, and the alert and failure logs. It names no tracer, so the agent's runs are traced nowhere
 * until a backend is added (concept/measurement.md#errors-logs-and-traces). Sign-in's token store
 * goes along so a person taken off access.yaml in chat loses their tokens too; the token commands
 * themselves refuse chat.
 */
export function chatAgentOptions(
  config: Config,
  stores: Stores,
  {
    tokens,
    schedule,
  }: { readonly tokens?: TokenStore | undefined; readonly schedule?: Schedule | undefined } = {},
): ChatAgentOptions {
  // Pages reach the agent only through the stack's outbound proxy. Without one, web.read says
  // it can't read pages (concept/agent-runtime.md#untrusted-content).
  const proxy = config.outboundProxyUrl;
  const web = proxy === undefined ? undefined : proxyWebReader(proxy);
  const contextOf = async (email: string): Promise<Context> =>
    contextFor(
      config,
      email,
      { name: "chat" },
      {
        report: reportDraft,
        stores,
        web,
        tokens,
        schedule,
        migrateStores: storeMigration(config, logFailure),
      },
    );
  return {
    contextOf,
    feedback: stores.feedback,
    ledger: stores.ledger,
    routines: stores.routines,
    onAlert: logAlert,
    onError: logFailure,
  };
}
