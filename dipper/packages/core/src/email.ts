// Sends email through Postmark's API (concept/hosting.md): sign-in links and invites, which the web
// server writes, and alerts' messages (concept/alerts.md#sending).
import type { Config } from "./config.ts";

const POSTMARK_URL = "https://api.postmarkapp.com/email";

/** Postmark answers within seconds; past this, the person can ask for another link. */
const TIMEOUT_MS = 15_000;

/** A plain-text email. */
export interface Mail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  /** What the email is, for the error when Postmark refuses it, such as "the sign-in email". */
  readonly what: string;
}

export type SendMail = (mail: Mail) => Promise<void>;

/**
 * A sender of email from `from`, such as "Dipper <sign-in@dipper.app>", with Postmark's server
 * token. Rejects when Postmark refuses an email.
 */
export function postmarkMail(token: string, from: string): SendMail {
  return async ({ to, subject, text, what }) => {
    const response = await fetch(POSTMARK_URL, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-postmark-server-token": token,
      },
      body: JSON.stringify({
        From: from,
        To: to,
        Subject: subject,
        TextBody: text,
        MessageStream: "outbound",
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Postmark didn't send ${what} (${String(response.status)}).`);
    }
  };
}

/** A sender for this stack, or undefined where its email settings aren't set. */
export function mailOf({ auth }: Pick<Config, "auth">): SendMail | undefined {
  return auth?.email && postmarkMail(auth.email.postmarkToken, auth.email.from);
}
