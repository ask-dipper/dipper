// Whether a routine's messages can go out by email (concept/alerts.md#sending): only on a Dipper with
// email set up. An alert that asked for it before then goes on, and its page says why none comes.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { said } from "../failure-words.ts";
import type { StoredRoutine } from "./schema.ts";

type Mailing = Pick<Context, "inboxMail">;

/** Why nothing can go out by email here, or undefined where it can. */
export const emailOff = ({ inboxMail }: Mailing): string | undefined =>
  inboxMail === undefined
    ? "Email isn't set up for this Dipper, so messages can only go to Inbox. Whoever hosts Dipper can set it up."
    : undefined;

/** Where an alert goes when nobody picks: both, or Inbox alone where nothing can go out by email. */
export const alertChannel = (context: Mailing): "inbox" | "both" =>
  emailOff(context) === undefined ? "both" : "inbox";

/** Refuses a channel someone asks for that nothing can go out on. */
export function refuseEmail(
  context: Mailing,
  ...asked: readonly (StoredRoutine["channel"] | undefined)[]
): void {
  if (
    emailOff(context) !== undefined &&
    asked.some((channel) => channel === "email" || channel === "both")
  ) {
    throw new CommandError("not_set_up", said("noEmail"));
  }
}
