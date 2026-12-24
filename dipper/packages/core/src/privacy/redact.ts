// Masks what looks like a secret or a person's email in text from outside Dipper, such as a run's
// log lines, before it reaches a person or the AI model. It errs toward masking: a log line with a
// masked id still reads, and a key in a chat never comes back.
import { replaceEmails } from "./emails.ts";

const MASKED = "(masked)";

// Log text can hold one unbroken word of any length, so no pattern here may start again inside a
// word it has already searched.

/** The lookahead only finds the name. Matching any word would take the next name as its value. */
const NAMED =
  /(?<![\w-])(?=[\w-]*(?:token|secret|passw(?:or)?d|api[-_]?key|apikey|authorization|private[-_]?key|access[-_]?key|credential|signature))([\w-]+)(["']?\s*[:=]\s*["']?)([^\s"',;&)}\]]+)/gi;
const SCHEME = /\b(Bearer|Basic)\s+[\w+/=.~-]{8,}/gi;
/** Up to the last @ before the path: a password may hold one, or stand with no user name. */
const URL_LOGIN = /(:\/\/)[^\s/]+@/g;
const PEM = /-----BEGIN [A-Z ]+-----[\s\S]*?(?:-----END [A-Z ]+-----|$)/g;
const PREFIXED =
  /\b(?:sk|pk|rk)[-_][\w-]{16,}|\b(?:shp[a-z]{2}|gh[pousr]|xox[a-z])[-_][\w-]{10,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g;
const EMAIL = { local: /[\w.+-]/, domain: /@[\w-]+(?:\.[\w-]+)+/g };
/** A long run of letters and digits with no spaces: a key, a token, or a hash. */
const OPAQUE = /[\w+/=-]{32,}/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a long run of characters reads as a secret: mixed letters and digits, not a run id. */
function isOpaque(text: string): boolean {
  return !UUID.test(text) && /\d/.test(text) && /[a-z]/i.test(text) && !text.includes("__");
}

/** The text with secrets and emails masked. */
export function redacted(text: string): string {
  const keysMasked = text
    .replace(PEM, MASKED)
    .replace(URL_LOGIN, `$1${MASKED}@`)
    .replace(SCHEME, `$1 ${MASKED}`)
    .replace(NAMED, `$1$2${MASKED}`)
    .replace(PREFIXED, MASKED);
  return replaceEmails(keysMasked, EMAIL, () => MASKED).replace(OPAQUE, (found) =>
    isOpaque(found) ? MASKED : found,
  );
}
