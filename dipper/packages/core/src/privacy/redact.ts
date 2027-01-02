// Masks what looks like a secret or a person's email in text from outside Dipper, such as a run's
// log lines, before it reaches a person or the AI model. It errs toward masking: a log line with a
// masked id still reads, and a key in a chat never comes back.
import { LETTERS } from "./mask.ts";

const MASKED = "(masked)";

// No pattern starts with an open-ended run of characters: each start would read a long line to its
// end again, and hold up the server.

/** The end of a secret's name, and what stands between it and the value. */
const NAME = String.raw`((?:token|secret|passw(?:or)?d|api[-_]?key|authorization|private[-_]?key|access[-_]?key|credential|signature)[\w-]{0,64}\\*["']?\s*[:=]\s*)`;
/**
 * A value in quotes, to the same quote or the line's end where it was cut off. The quotes can be
 * escaped, as in JSON that a message holds as text.
 */
const QUOTED = String.raw`(\\*["'])(?!\2)[^\n]*?(?:(?<!\\)\2|$)`;
const NAMED = new RegExp(String.raw`${NAME}(?:${QUOTED}|[^\s"',;&)}\]]+)`, "gim");
const SCHEME = /\b(Bearer|Basic)\s+[\w+/=.~-]{8,}/gi;
/** The user can be empty, as Redis writes it, and the password can hold an @. */
const URL_LOGIN = /(:\/\/)[^\s/:@]*:[^\s/]+@/g;
const PEM = /-----BEGIN [A-Z ]+-----[\s\S]*?(?:-----END [A-Z ]+-----|$)/g;
const PREFIXED =
  /\b(?:sk|pk|rk)[-_][\w-]{16,}|\b(?:shp[a-z]{2}|gh[pousr]|xox[a-z])[-_][\w-]{10,}|\bAKIA[A-Z0-9]{16}\b/g;
const EMAIL = new RegExp(
  String.raw`[${LETTERS}\w.+-]{1,64}@[${LETTERS}\w-]+(?:\.[${LETTERS}\w-]+)+`,
  "gu",
);
/** A long run of letters and digits with no spaces: a key, a token, or a hash. */
const OPAQUE = /[\w+/=-]{32,}/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a long run of characters reads as a secret: mixed letters and digits, not a run id. */
function isOpaque(text: string): boolean {
  return !UUID.test(text) && /\d/.test(text) && /[a-z]/i.test(text) && !text.includes("__");
}

/** The text with secrets and emails masked. */
export function redacted(text: string): string {
  return text
    .replace(PEM, MASKED)
    .replace(URL_LOGIN, `$1${MASKED}@`)
    .replace(SCHEME, `$1 ${MASKED}`)
    .replace(NAMED, `$1$2${MASKED}$2`)
    .replace(PREFIXED, MASKED)
    .replace(EMAIL, MASKED)
    .replace(OPAQUE, (found) => (isOpaque(found) ? MASKED : found));
}
