// Runs alerts on their schedules (concept/alerts.md#schedule).
import {
  ownerContext,
  pagesUrlOf,
  readClientConfig,
  runDueAlerts,
  writeMessage,
  type AlertMessage,
  type Config,
  type Stores,
} from "@dipper/core";
import { postmarkMail } from "./email.ts";
import { startMinuteSchedule } from "./schedule.ts";
import { log, reportError } from "./telemetry/log.ts";

/**
 * Sends one of an alert's messages to its owner as plain text, through Postmark
 * (concept/alerts.md#sending). A stack without Postmark's token sends nothing, and says so. The
 * log line says only the kind of message, never the alert's name, its owner, or what its check
 * found.
 */
async function deliver(config: Config, message: AlertMessage): Promise<void> {
  const { channel, owner } = message.alert;
  const email = config.auth?.email;
  if (email === undefined) {
    throw new Error(`This stack has no ${channel} channel for alerts.`);
  }
  const { timezone } = await readClientConfig(config.repoDir);
  const written = writeMessage(message, { timezone, pagesUrl: pagesUrlOf(config) });
  const send = postmarkMail(email.postmarkToken, email.from);
  await send({ to: owner, ...written, what: "an alert's email" });
  log("info", "alert_message_sent", { kind: message.kind, channel });
}

/** Checks the stack's due alerts each minute, each one run as its owner. */
export function startAlerts(config: Config, stores: Stores): () => Promise<void> {
  const failed = "alert_scheduler_failed";
  return startMinuteSchedule(
    async () =>
      runDueAlerts({
        store: stores.alerts,
        settings: async () => {
          const { timezone, alertSettings } = await readClientConfig(config.repoDir);
          return { timezone, ...alertSettings };
        },
        contextOf: async (owner) => ownerContext(config, owner, stores),
        deliver: async (message) => deliver(config, message),
        now: () => new Date(),
        report: (error) => {
          reportError(failed, error);
        },
      }),
    { alive: "alert_scheduler_ran", failed },
    config.client,
  );
}
