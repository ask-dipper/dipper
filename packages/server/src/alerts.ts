// Runs alerts on their schedules (concept/alerts.md#schedule). This process makes a pass each
// minute, since a stack has one web server and nothing else that wakes. A pass that is still
// running when the next is due is left to finish.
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
import { postmarkMail, type Mail } from "./email.ts";
import { startMinuteSchedule, type MinuteScheduleOptions, type Pass } from "./schedule.ts";
import { log, reportError } from "./telemetry/log.ts";

/** Reports a failed pass or message by its class. */
function failed(error: unknown): void {
  reportError("alert_scheduler_failed", error);
}

/** Sends one of an alert's messages to its owner. Rejects when it couldn't be sent. */
export type Channel = (message: AlertMessage) => Promise<void>;

/** The channels this stack can send on, by the name an alert keeps (concept/alerts.md#sending). */
export type Channels = Partial<Record<AlertMessage["alert"]["channel"], Channel>>;

/**
 * The email channel: the message as plain text to the alert's owner, through Postmark. The log
 * line says only the kind of message, never the alert's name, its owner, or what its check found.
 */
export function emailChannel(send: (mail: Mail) => Promise<void>, config: Config): Channel {
  return async (message) => {
    const { timezone } = await readClientConfig(config.repoDir);
    const written = writeMessage(message, { timezone, pagesUrl: pagesUrlOf(config) });
    await send({ to: message.alert.owner, ...written, what: "an alert's email" });
    log("info", "alert_message_sent", { kind: message.kind, channel: "email" });
  };
}

/** The channels the stack's settings allow: email where Postmark's token is set. */
export function channelsOf(config: Config): Channels {
  const email = config.auth?.email;
  return email === undefined
    ? {}
    : { email: emailChannel(postmarkMail(email.postmarkToken, email.from), config) };
}

/** Sends on the alert's channel. A stack without that channel sends nothing, and says so. */
function deliverOn(channels: Channels): Channel {
  return async (message) => {
    const channel = channels[message.alert.channel];
    if (channel === undefined) {
      throw new Error(`This stack has no ${message.alert.channel} channel for alerts.`);
    }
    await channel(message);
  };
}

/** A pass over the stack's alerts, each check run as its owner. */
export function alertPass(
  config: Config,
  stores: Stores,
  channels: Channels = channelsOf(config),
): Pass {
  return async (now) =>
    runDueAlerts({
      store: stores.alerts,
      settings: async () => {
        const { timezone, alertSettings } = await readClientConfig(config.repoDir);
        return { timezone, ...alertSettings };
      },
      contextOf: async (owner) => ownerContext(config, owner, stores),
      deliver: deliverOn(channels),
      now,
      report: failed,
    });
}

/**
 * Makes a pass when the server starts and each minute after. A pass that fails is logged and the
 * next still runs. Every ten minutes a finished pass logs that the scheduler is running, with the
 * client's name where it is set, so a scheduler that stops shows as the line going missing
 * (concept/measurement.md#uptime-and-missed-schedules). Returns a function that stops and drains the schedule.
 */
export function startAlerts(pass: Pass, options: MinuteScheduleOptions = {}): () => Promise<void> {
  return startMinuteSchedule(
    pass,
    { alive: "alert_scheduler_ran", failed: "alert_scheduler_failed" },
    options,
  );
}
