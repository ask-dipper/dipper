// Invite emails (concept/access.md#invites): tells a person access.yaml lists that they can sign
// in, and says who has signed in before. The email's link opens the sign-in page with their
// address filled in. It signs nobody in, so a forwarded invite lets nobody in.
import type { Invite, Invites } from "@dipper/core";
import type { Mail } from "./email.ts";
import { linkCap } from "./limits.ts";

const HOUR_MS = 60 * 60 * 1000;

/** The invite email, as plain text. */
function inviteMail({ to, from }: Invite, baseUrl: string): Mail {
  const link = new URL("/", baseUrl);
  link.searchParams.set("email", to);
  return {
    to,
    subject: `${from} invited you to Dipper`,
    text: [
      `${from} added you to Dipper, where your team's numbers live.`,
      `Sign in with this email address here: ${link.href}`,
      "The link only opens the sign-in page. If you weren't expecting this, you can ignore it.",
    ].join("\n\n"),
    what: "the invite email",
  };
}

export interface InviteOptions {
  readonly baseUrl: string;
  /** Unset where Dipper sends no email. */
  readonly sendMail: ((mail: Mail) => Promise<void>) | undefined;
  /** Whether an account exists for the email, which is so once its owner has signed in. */
  readonly hasAccount: (email: string) => Promise<boolean>;
  readonly now?: () => number;
}

/** Invites sent through `sendMail`, at most one an hour to each person. */
export function invitesFor({ baseUrl, sendMail, hasAccount, now }: InviteOptions): Invites {
  const sendCapped = linkCap(1, HOUR_MS, now);
  return {
    ...(sendMail === undefined
      ? {}
      : {
          send: async (invite: Invite) =>
            sendCapped(invite.to, async () => sendMail(inviteMail(invite, baseUrl))),
        }),
    signedIn: async (emails) => {
      const found = await Promise.all(
        emails.map(async (email) => ((await hasAccount(email)) ? [email.toLowerCase()] : [])),
      );
      return new Set(found.flat());
    },
  };
}
