// The sign-in link's email (concept/hosting.md). Core's email.ts sends it, as it sends alerts.
import { postmarkMail } from "@dipper/core";

/** A sender of sign-in links. */
export function postmark(token: string, from: string): (to: string, link: string) => Promise<void> {
  const send = postmarkMail(token, from);
  return async (to, link) =>
    send({
      to,
      subject: "Sign in to Dipper",
      text: [
        `Open this link to sign in to Dipper: ${link}`,
        "It works once, for 5 minutes. If you didn't ask to sign in, you can ignore this email.",
      ].join("\n\n"),
      what: "the sign-in email",
    });
}
