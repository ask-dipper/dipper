// Sends an alert's messages (concept/alerts.md#sending), on the channels this stack has.
import type { Config } from "../config.ts";
import { pagesUrlOf, readClientConfig } from "../context.ts";
import { writeMessage } from "./message.ts";
import type { AlertMessage } from "./scheduler.ts";

/** The port alerts' email goes out through. The web server sends it with Postmark. */
export type SendMail = (mail: {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  /** What the email is, for the error when it is refused, such as "an alert's email". */
  readonly what: string;
}) => Promise<void>;

/**
 * A sender of alerts' messages: as plain text by email to the alert's owner. Without `mail` it
 * sends nothing, and says so. `sent` is told only the kind of message, never the alert's name, its
 * owner, or what its check found.
 */
export function alertDelivery(
  config: Config,
  mail: SendMail | undefined,
  sent: (kind: AlertMessage["kind"]) => void,
): (message: AlertMessage) => Promise<void> {
  return async (message) => {
    if (mail === undefined) {
      throw new Error("This stack has no email channel for alerts.");
    }
    const { timezone } = await readClientConfig(config.repoDir);
    const written = writeMessage(message, { timezone, pagesUrl: pagesUrlOf(config) });
    await mail({ to: message.alert.owner, ...written, what: "an alert's email" });
    sent(message.kind);
  };
}
