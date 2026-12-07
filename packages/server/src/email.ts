// Sends email through Postmark's API (concept/hosting.md): sign-in links, and alerts' messages
// (concept/alerts.md#sending).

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

/**
 * A sender of email from `from`, such as "Dipper <sign-in@dipper.app>", with Postmark's server
 * token. Rejects when Postmark refuses an email. Tests pass a local `url` in place of Postmark's.
 */
export function postmarkMail(
  token: string,
  from: string,
  url = POSTMARK_URL,
): (mail: Mail) => Promise<void> {
  return async ({ to, subject, text, what }) => {
    const response = await fetch(url, {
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

/** A sender of sign-in links. */
export function postmark(
  token: string,
  from: string,
  url = POSTMARK_URL,
): (to: string, link: string) => Promise<void> {
  const send = postmarkMail(token, from, url);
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
