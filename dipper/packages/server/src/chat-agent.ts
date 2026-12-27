// What the web server opens the chat's agent with (concept/chat.md): each person's command context
// as commands on the web get it, with the app drafts and the stores, on the chat surface; the usage
// ledger each run's AI model use is written to; and AI usage alerts and failures in the agent's
// background work, in the server's log (concept/models-and-usage.md#caps).
import type { AgentOptions } from "@dipper/agent";
import { contextFor, type Config, type Context, type Stores, type UsageAlert } from "@dipper/core";
import type { Services } from "./services.ts";
import { log, reportError } from "./telemetry/log.ts";

/** Logs that the month's AI model spend crossed a line, with its numbers and nobody's data or name. */
function logAlert(alert: UsageAlert): void {
  const { alert: line, month, spentUsd } = alert;
  const { fairUseUsd, ceilingUsd, hostLimitUsd, personLimitUsd } = alert;
  log("warn", "ai_usage_alert", {
    alert: line,
    month,
    spent_usd: spentUsd,
    ...(fairUseUsd === undefined ? {} : { fair_use_usd: fairUseUsd }),
    ...(ceilingUsd === undefined ? {} : { ceiling_usd: ceilingUsd }),
    ...(hostLimitUsd === undefined ? {} : { host_limit_usd: hostLimitUsd }),
    ...(personLimitUsd === undefined ? {} : { person_limit_usd: personLimitUsd }),
  });
}

/**
 * Warns, as the server starts, that nobody said what may be spent on the server's own AI keys. Until
 * they do, admins can't raise the workspace's limit while Dipper runs on one of those keys.
 */
export function warnNoHostLimit({
  aiServerKeys = [],
  aiHostLimit,
  aiLocal,
  piAuthFile,
}: Pick<Config, "aiServerKeys" | "aiHostLimit" | "aiLocal" | "piAuthFile">): void {
  if (aiServerKeys.length === 0 || aiHostLimit !== undefined) {
    return;
  }
  if (aiLocal !== true && piAuthFile === undefined) {
    log("warn", "ai_host_limit_not_set", {
      setting: "DIPPER_AI_HOST_LIMIT",
      providers: aiServerKeys.join(", "),
    });
  }
}

/**
 * Logs a failure in the agent's background work, such as a run that couldn't be recorded, by its
 * class, and reports it (reportError). Thrown instead, it would end the server for everyone.
 */
function logFailure(error: unknown): void {
  reportError("agent_background_failed", error);
}

type ChatAgentOptions = Required<
  Pick<
    AgentOptions,
    | "accounts"
    | "contextOf"
    | "feedback"
    | "keychain"
    | "ledger"
    | "onAlert"
    | "onError"
    | "routines"
  >
>;

/**
 * The agent's options for this server: the person's context with the server's services, the ledger,
 * the review list its gaps go to, and the alert and failure logs. It names no tracer, so the
 * agent's runs are traced nowhere until a backend is added
 * (concept/measurement.md#errors-logs-and-traces). The services reach sign-in, so a person taken
 * off access.yaml in chat loses their sign-ins and tokens too; the token commands themselves
 * refuse chat.
 */
export function chatAgentOptions(
  config: Config,
  stores: Stores,
  services: Services,
): ChatAgentOptions {
  const contextOf = async (email: string): Promise<Context> =>
    contextFor(config, email, { name: "chat" }, await services());
  return {
    contextOf,
    accounts: async () => (await services()).accounts,
    keychain: stores.keychain,
    feedback: stores.feedback,
    ledger: stores.ledger,
    routines: stores.routines,
    onAlert: logAlert,
    onError: logFailure,
  };
}
